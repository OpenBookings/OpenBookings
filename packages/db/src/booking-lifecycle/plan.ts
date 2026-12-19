/**
 * The decisions behind each booking action, without the database or Stripe:
 * which rooms, which rule, how much. `booking-lifecycle/index.ts` reads the
 * rows, calls these, and writes what they decide.
 */
import {
  calculateRefund,
  earlyDepartureRange,
  type Amounts,
  type NightValue,
  type PolicySnapshot,
  type RefundResult,
} from "@openbookings/pricing";

export type RefundReason =
  | "guest_cancellation"
  | "early_departure"
  | "no_show"
  | "host_cancellation"
  | "property_unable"
  | "travel_restriction"
  | "goodwill";

/** One reserved room as the lifecycle sees it. Every amount is in cents. */
export type RoomState = {
  reservationId: string;
  snapshot: PolicySnapshot;
  nights: NightValue[];
  cancelledAt: Date | null;
  /** Refunded on this room so far (refund rows that did not fail), cents. */
  refundedCents: number;
};

export type PlannedRefund = {
  reservationId: string;
  reason: RefundReason;
  /** What the policy says, for the record. */
  result: RefundResult;
  /** What is actually refunded, cents: the policy's amount, capped at what is left on the room. */
  refund: Amounts;
};

export type PlanError =
  | "not_found"
  | "already_cancelled"
  | "not_allowed"
  | "nothing_to_refund"
  | "invalid_amount";
type Planned<T> = ({ ok: true } & T) | { ok: false; error: PlanError };

/** What a room's guest paid, cents: every night's price and tourist tax. */
export function roomPaidCents(room: Pick<RoomState, "nights">): number {
  return room.nights.reduce((sum, n) => sum + n.priceCents + (n.touristTaxCents ?? 0), 0);
}

function capped(room: RoomState, reason: RefundReason, result: RefundResult, bookingLeftCents: number): PlannedRefund {
  const left = Math.max(0, Math.min(roomPaidCents(room) - room.refundedCents, bookingLeftCents));
  const total = Math.min(result.refund.totalCents, left);
  // Tourist tax first: it is never the host's money to keep.
  const touristTax = Math.min(result.refund.touristTaxCents, total);
  return {
    reservationId: room.reservationId,
    reason,
    result,
    refund: { accommodationCents: total - touristTax, touristTaxCents: touristTax, totalCents: total },
  };
}

const sumCents = (rooms: PlannedRefund[]) => rooms.reduce((sum, r) => sum + r.refund.totalCents, 0);

/**
 * Cap each room at what is left on it AND, room by room, at what is left on
 * the whole booking: goodwill refunds belong to no room, so a per-room cap
 * alone would let goodwill-then-cancel refund more than was paid.
 */
function cappedAll(
  items: { room: RoomState; reason: RefundReason; result: RefundResult }[],
  bookingLeftCents: number | undefined,
): PlannedRefund[] {
  let left = bookingLeftCents === undefined ? Number.POSITIVE_INFINITY : Math.max(0, bookingLeftCents);
  return items.map(({ room, reason, result }) => {
    const planned = capped(room, reason, result, left);
    left -= planned.refund.totalCents;
    return planned;
  });
}

/**
 * Cancel some rooms (`reservationIds`) or every room still active (`null`).
 * A guest gets their tier; a host cancelling gets the guest everything back
 * (Annex B B.5.4).
 */
export function planCancellation(i: {
  rooms: RoomState[];
  reservationIds: string[] | null;
  actor: "guest" | "host";
  now: Date;
  /** What is left unrefunded on the whole booking, cents. */
  bookingLeftCents?: number;
}): Planned<{ rooms: PlannedRefund[]; cancelsBooking: boolean; totalCents: number }> {
  const ids = i.reservationIds ?? i.rooms.filter((r) => !r.cancelledAt).map((r) => r.reservationId);
  const chosen = ids.map((id) => i.rooms.find((r) => r.reservationId === id));
  if (chosen.some((r) => !r)) return { ok: false, error: "not_found" };
  const active = (chosen as RoomState[]).filter((r) => !r.cancelledAt);
  if (active.length === 0) return { ok: false, error: "already_cancelled" };

  const reason: RefundReason = i.actor === "host" ? "host_cancellation" : "guest_cancellation";
  const rooms = cappedAll(
    active.map((room) => ({
      room,
      reason,
      result: calculateRefund(
        room.snapshot,
        room.nights,
        reason === "host_cancellation" ? { kind: "host_cancellation" } : { kind: "guest_cancellation", at: i.now },
      ),
    })),
    i.bookingLeftCents,
  );
  const stillActive = i.rooms.filter((r) => !r.cancelledAt && !active.includes(r));
  return { ok: true, rooms, cancelsBooking: stillActive.length === 0, totalCents: sumCents(rooms) };
}

/**
 * The guest left after `lastNightStayed`. It has to be a night of the stay
 * and not the last one: leaving after the last night is just checking out.
 *
 * `roomRefundCents` is how much of the unused nights' room price the hotel
 * refunds, for the whole booking (Annex B B.5.2: the hotel decides). It is
 * shared over the rooms in order, each up to its own unused nights, and never
 * below what a room's own rules require (rooms booked under rev. 3 keep their
 * nights after the next 7). Left out = that minimum. `range` is what the hotel
 * can choose from, for the whole booking.
 */
export function planEarlyDeparture(i: {
  rooms: RoomState[];
  lastNightStayed: string;
  roomRefundCents?: number;
  /** What is left unrefunded on the whole booking, cents. */
  bookingLeftCents?: number;
}): Planned<{ rooms: PlannedRefund[]; totalCents: number; range: { minCents: number; maxCents: number } }> {
  const active = i.rooms.filter((r) => !r.cancelledAt);
  const stayNights = active[0]?.nights.map((n) => n.date) ?? [];
  const index = stayNights.indexOf(i.lastNightStayed);
  if (index < 0 || index >= stayNights.length - 1) return { ok: false, error: "not_allowed" };
  if (i.roomRefundCents !== undefined && !Number.isSafeInteger(i.roomRefundCents)) return { ok: false, error: "invalid_amount" };

  const ranges = active.map((room) => earlyDepartureRange(room.snapshot, room.nights, i.lastNightStayed));
  const range = {
    minCents: ranges.reduce((sum, r) => sum + r.minCents, 0),
    maxCents: ranges.reduce((sum, r) => sum + r.maxCents, 0),
  };
  // What the hotel adds on top of the rooms' minimums, room by room.
  let extra = Math.max(0, (i.roomRefundCents ?? range.minCents) - range.minCents);

  const rooms = cappedAll(
    active.map((room, n) => {
      const add = Math.min(extra, ranges[n].maxCents - ranges[n].minCents);
      extra -= add;
      return {
        room,
        reason: "early_departure" as const,
        result: calculateRefund(room.snapshot, room.nights, {
          kind: "early_departure",
          lastNightStayed: i.lastNightStayed,
          roomRefundCents: ranges[n].minCents + add,
        }),
      };
    }),
    i.bookingLeftCents,
  );
  return { ok: true, rooms, totalCents: sumCents(rooms), range };
}

/**
 * The guest never came (Annex B B.5.1). The room price is kept; each room's
 * tourist tax goes back, except what its town charges on nights paid for but
 * not stayed. Rooms booked under rev. 3 get nothing back. Rooms with nothing
 * to refund are in the plan with 0 and are not written.
 */
export function planNoShow(i: { rooms: RoomState[]; bookingLeftCents?: number }): { rooms: PlannedRefund[]; totalCents: number } {
  const rooms = cappedAll(
    i.rooms
      .filter((r) => !r.cancelledAt)
      .map((room) => ({ room, reason: "no_show" as const, result: calculateRefund(room.snapshot, room.nights, { kind: "no_show" }) })),
    i.bookingLeftCents,
  );
  return { rooms, totalCents: sumCents(rooms) };
}

/**
 * A goodwill refund (Path A, the host's choice), capped at what is left
 * unrefunded. Every amount is in cents.
 *
 * `amountCents` comes from the client. It must be a whole number of cents,
 * and every comparison here is written so NaN fails it: `NaN <= 0` is false,
 * so a `<= 0` guard would let NaN through to the refund row.
 */
export function planGoodwill(i: { paidCents: number; refundedCents: number; amountCents: number }): Planned<{ amountCents: number }> {
  if (!Number.isSafeInteger(i.amountCents)) return { ok: false, error: "invalid_amount" };
  const left = Math.max(0, i.paidCents - i.refundedCents);
  const amountCents = Math.min(i.amountCents, left);
  if (!(amountCents > 0)) return { ok: false, error: "nothing_to_refund" };
  return { ok: true, amountCents };
}
