"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { userCan, type Permission } from "@openbookings/authz";
import { queryOne } from "@openbookings/db";
import {
  cancelRooms,
  issueGoodwillRefund,
  markCheckedIn,
  markNoShow,
  previewRefund,
  recordEarlyDeparture,
  retryRefunds,
  type LifecycleDeps,
  type LifecycleResult,
} from "@openbookings/db/booking-lifecycle";
import { captureOutcome } from "@openbookings/mailing/tracking";
import * as Sentry from "@sentry/nextjs";
import { findRefundForRow, isDefiniteRefundFailure, refundPayment } from "@openbookings/stripe";
import { ringBookingChanged } from "@/lib/apps/doorbell";
import { getServerSession } from "@/lib/auth";
import { currentPropertyPin, pinnedAccess, switchedReason, type PinnedAccess } from "@/lib/current-property";
import { goodwillRefund, roomRefundAmount } from "./goodwill-amount";
import { sendCancellation, sendRefundMail } from "@/lib/mailing/booking-mail";
import { ACTION_PERMISSION, CHOOSE_ROOM_REFUND_PERMISSION, RETRY_REFUND_PERMISSION } from "./permissions";

/**
 * The host's booking actions. Each one re-checks, on the server, that the
 * signed-in member's role allows that action at the booking's property (see
 * ./permissions.ts), and that the property is the current hotel: the booking
 * id comes from the client and is trusted for nothing else. What may happen and how much is refunded is decided in
 * @openbookings/db/booking-lifecycle.
 */

const RESERVATIONS = "/dashboard/bookings/reservations";
const deps: LifecycleDeps = {
  refund: refundPayment,
  isDefiniteFailure: isDefiniteRefundFailure,
  findRefund: findRefundForRow,
  // A refund that didn't go through is money a guest is owed: make it loud.
  onRefundProblem: ({ error, ...context }) =>
    Sentry.captureException(error, { tags: { area: "refunds" }, extra: context }),
};

type HostActor = { kind: "host"; userId: string };

async function hostAccess(bookingId: string, permission: Permission): Promise<HostActor | { refused: PinnedAccess }> {
  const session = await getServerSession();
  if (!session) throw new Error("Unauthenticated");
  const booking = await queryOne<{ hotel_id: string }>(
    `SELECT hotel_id FROM bookings WHERE id = $1::uuid`,
    [bookingId],
  ).catch(() => null);
  // Out of scope and missing look the same: not_found either way.
  if (!booking) return { refused: "denied" };
  const access = await pinnedAccess(await currentPropertyPin(), (pin) =>
    userCan(session, booking.hotel_id, permission, pin),
  );
  return access === "ok" ? { kind: "host", userId: session.user.id } : { refused: access };
}

async function hostFor(bookingId: string, permission: Permission): Promise<HostActor | null> {
  const access = await hostAccess(bookingId, permission);
  return "refused" in access ? null : access;
}

async function run(
  bookingId: string,
  permission: Permission,
  act: (actor: HostActor) => Promise<LifecycleResult>,
): Promise<LifecycleResult | { ok: false; error: "not_found"; reason?: "property-switched" }> {
  const actor = await hostAccess(bookingId, permission);
  // A booking at another hotel than the current one also says so (a stale tab).
  if ("refused" in actor) return { ok: false, error: "not_found", ...switchedReason(actor.refused) };
  const result = await act(actor);
  revalidatePath(RESERVATIONS);
  return result;
}

export async function hostCancelRooms(bookingId: string, reservationIds: string[] | null) {
  return run(bookingId, ACTION_PERMISSION.cancel, async (actor) => {
    const result = await cancelRooms(deps, { bookingId, actor, reservationIds });
    if (result.ok && result.cancelled) {
      ringBookingChanged(bookingId);
      await sendCancellation(bookingId, result.cancelled);
    }
    return result;
  });
}

export async function hostMarkCheckedIn(bookingId: string) {
  return run(bookingId, ACTION_PERMISSION.mark_checked_in, async (actor) => {
    const result = await markCheckedIn(deps, { bookingId, actor });
    if (result.ok) after(() => captureOutcome("stay_marked_arrived", { userId: actor.userId }));
    return result;
  });
}

/** The room price is kept; the tourist tax goes back as the booking's rules say, and the guest hears of it. */
export async function hostMarkNoShow(bookingId: string) {
  return run(bookingId, ACTION_PERMISSION.mark_no_show, async (actor) => {
    const result = await markNoShow(deps, { bookingId, actor });
    if (result.ok && result.refunds.length > 0) await sendRefundMail(bookingId, "no_show", result.refunds);
    return result;
  });
}

/** Any amount typed is the host's choice and needs the refund grant; left out, the booking's rules decide. */
const earlyDeparturePermission = (roomRefundCents: number | undefined): Permission =>
  roomRefundCents === undefined ? ACTION_PERMISSION.record_early_departure : CHOOSE_ROOM_REFUND_PERMISSION;

/**
 * `roomRefund` is the text the host typed for the unused nights' room price
 * ("0" for nothing; "" for the least the booking's rules allow), read into
 * cents here. The tourist tax for those nights follows the booking's rules.
 */
export async function hostRecordEarlyDeparture(bookingId: string, lastNightStayed: string, roomRefund: string) {
  const parsed = roomRefundAmount.safeParse(roomRefund);
  if (!parsed.success) return { ok: false, error: "invalid_amount" } satisfies LifecycleResult;
  return run(bookingId, earlyDeparturePermission(parsed.data), async (actor) => {
    const result = await recordEarlyDeparture(deps, { bookingId, actor, lastNightStayed, roomRefundCents: parsed.data });
    if (result.ok) {
      ringBookingChanged(bookingId);
      await sendRefundMail(bookingId, "early_departure", result.refunds);
    }
    return result;
  });
}

/**
 * `refund.roomPrice` is the text the host typed ("12,50"), whatever the browser
 * sent; it is read into cents here. `refund.touristTax`: all that is left, or none.
 */
export async function hostGoodwillRefund(bookingId: string, refund: { roomPrice: string; touristTax: boolean }) {
  const parsed = goodwillRefund.safeParse(refund);
  if (!parsed.success) return { ok: false, error: "invalid_amount" } satisfies LifecycleResult;
  return run(bookingId, ACTION_PERMISSION.goodwill_refund, async (actor) => {
    const result = await issueGoodwillRefund(deps, { bookingId, actor, ...parsed.data });
    if (result.ok) await sendRefundMail(bookingId, "goodwill", result.refunds);
    return result;
  });
}

export async function hostRetryRefunds(bookingId: string) {
  return run(bookingId, RETRY_REFUND_PERMISSION, async () => {
    const result = await retryRefunds(deps, { bookingId });
    if (result.ok) await sendRefundMail(bookingId, "retry", result.refunds);
    return result;
  });
}

/**
 * What an early departure after `lastNightStayed` would refund, for the
 * confirm dialog, with the room price the host has typed so far (`roomRefund`;
 * empty or unreadable = the least the rules allow), and the range it can choose from.
 */
export async function hostPreviewEarlyDeparture(bookingId: string, lastNightStayed: string, roomRefund = "") {
  const parsed = roomRefundAmount.safeParse(roomRefund);
  if (!(await hostFor(bookingId, earlyDeparturePermission(parsed.data)))) return null;
  return previewRefund({
    bookingId,
    reservationIds: null,
    event: { kind: "early_departure", lastNightStayed, roomRefundCents: parsed.success ? parsed.data : undefined },
  });
}

/** What marking a no-show would refund (the tourist tax, by the booking's rules), for the confirm dialog. */
export async function hostPreviewNoShow(bookingId: string) {
  if (!(await hostFor(bookingId, ACTION_PERMISSION.mark_no_show))) return null;
  return previewRefund({ bookingId, reservationIds: null, event: { kind: "no_show" } });
}
