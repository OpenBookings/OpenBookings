import { HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import type { RefundParts, RoomState } from "@openbookings/db/booking-lifecycle";
import { buildPolicySnapshot, POLICY_VERSION, type CancellationTier, type NightValue } from "@openbookings/pricing";
import { DEFAULT_COMMISSION_RATE } from "@openbookings/stripe/commission-rate";
import { applicationFeeCents } from "@openbookings/stripe/fees";
import { roomsTotalCents } from "@openbookings/db/booking-lifecycle";
import type { CalculatorState } from "../host/calculator";
import { normalizeBookingReference, type HostBooking } from "../host/queries";

/** The rules of bookings made before 18 December 2026. */
export const OLD_RULES = "annex-b-2026-10-30-rev3";

const DAY = 86_400_000;
const NOTHING: RefundParts = { roomPriceCents: 0, touristTaxCents: 0 };

/**
 * A booking the questions and tests are about, with real numbers for the
 * calculator. The defaults are OB-9BF6-209D: 14 to 18 December 2026, two
 * rooms at €295.00 and €17.70 tourist tax a night, made under the old rules.
 */
export function fakeBooking(
  i: {
    arrival?: string;
    nights?: number;
    rooms?: number;
    priceCents?: number | number[];
    taxCents?: number;
    /** The part of the tax the town also charges on nights not stayed. */
    unstayedTaxCents?: number;
    tier?: CancellationTier;
    rules?: string;
    confirmedAt?: string;
    status?: CalculatorState["booking"]["status"];
    /** Last night stayed, once an early departure is recorded. */
    departed?: string;
    /** Refunded per room, and who cancelled it and when. */
    room?: Partial<Pick<RoomState, "refunded" | "cancelledAt" | "cancelledBy">>[];
    /** Refunds that belong to no room (Refund booking). */
    onBooking?: RefundParts;
    inStripeCents?: number;
    notThroughCents?: number;
    disputeLost?: boolean;
    actions?: CalculatorState["actions"];
  } = {},
): CalculatorState {
  const arrival = i.arrival ?? "2026-12-14";
  const count = i.nights ?? 4;
  const price = (n: number) => (Array.isArray(i.priceCents) ? i.priceCents[n]! : (i.priceCents ?? 29_500));
  const nights: NightValue[] = Array.from({ length: count }, (_, n) => ({
    date: new Date(Date.parse(`${arrival}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10),
    priceCents: price(n),
    touristTaxCents: i.taxCents ?? 1_770,
    ...(i.unstayedTaxCents === undefined ? {} : { unstayedTaxCents: i.unstayedTaxCents }),
  }));
  const snapshot = {
    ...buildPolicySnapshot({
      tier: i.tier ?? "flex",
      timeZone: "Europe/Amsterdam",
      checkInTime: "15:00",
      arrivalDate: arrival,
      confirmedAt: new Date(i.confirmedAt ?? "2026-11-01T10:00:00Z"),
    }),
    policyVersion: i.rules ?? OLD_RULES,
  };
  const rooms: RoomState[] = Array.from({ length: i.rooms ?? 2 }, (_, n) => ({
    reservationId: `room-${n + 1}`,
    snapshot,
    nights,
    cancelledAt: null,
    refunded: NOTHING,
    ...i.room?.[n],
  }));
  const refunded = [i.onBooking ?? NOTHING, ...rooms.map((r) => r.refunded)].reduce((a, b) => ({
    roomPriceCents: a.roomPriceCents + b.roomPriceCents,
    touristTaxCents: a.touristTaxCents + b.touristTaxCents,
  }));
  const inStripe = i.inStripeCents ?? 0;
  return {
    booking: { status: i.status ?? "confirmed", departed_early_on: i.departed ?? null },
    rooms,
    rulesKnown: true,
    actions: i.actions ?? ((i.status ?? "confirmed") === "confirmed" ? ["cancel", "mark_no_show", "goodwill_refund"] : ["goodwill_refund"]),
    // A refund made in Stripe counts as room price until staff split it.
    refunded: { ...refunded, roomPriceCents: refunded.roomPriceCents + inStripe },
    returnsCommission: { roomPriceCents: refunded.roomPriceCents, amountCents: refunded.roomPriceCents + refunded.touristTaxCents },
    refundedInStripeCents: inStripe,
    notThroughCents: i.notThroughCents ?? 0,
    disputeLost: i.disputeLost ?? false,
  };
}

export const NINE_B = () => fakeBooking();
export const NINE_B_NOW = (extra: Parameters<typeof fakeBooking>[0] = {}) => fakeBooking({ rules: POLICY_VERSION, ...extra });
/** Its commission, 4.5% of €2,360.00. */
export const NINE_B_COMMISSION = 10_620;

/** A booking a question is about: as the lookups return it, and as the calculator reads it. */
export type EvalBooking = { row: HostBooking; state: CalculatorState };

export function evalBooking(
  reference: string,
  fake: Parameters<typeof fakeBooking>[0] = {},
  guestName = "Sam Example",
): EvalBooking {
  const state = fakeBooking(fake);
  const nights = state.rooms[0]!.nights;
  const roomsTotal = roomsTotalCents(state.rooms);
  const tax = state.rooms.flatMap((r) => r.nights).reduce((s, n) => s + n.touristTaxCents, 0);
  const snapshot = state.rooms[0]!.snapshot;
  const cancelledAt = state.rooms.every((r) => r.cancelledAt) ? state.rooms[0]!.cancelledAt!.toISOString() : null;
  const row: HostBooking = {
    booking_id: `${normalizeBookingReference(reference)}-0000-4000-8000-000000000000`,
    status: state.booking.status,
    check_in_date: nights[0]!.date,
    check_out_date: new Date(Date.parse(`${nights.at(-1)!.date}T00:00:00Z`) + DAY).toISOString().slice(0, 10),
    total_cents: roomsTotal + tax,
    rooms_total_cents: roomsTotal,
    tourist_tax_cents: tax,
    commission_cents: applicationFeeCents(roomsTotal, DEFAULT_COMMISSION_RATE),
    currency: "EUR",
    stripe_payment_intent_id: "pi_eval",
    stripe_account_id: "acct_eval",
    cancellation_reason: null,
    cancelled_at: cancelledAt,
    created_at: snapshot.confirmedAt.toISOString(),
    guest_name: guestName,
    property_name: "Hotel Eval",
    timezone: "Europe/Amsterdam",
    confirmed_at: snapshot.confirmedAt.toISOString(),
    // The texts that go with its rules: 1.9 is the last agreement before those of 18 December 2026.
    terms_version: null,
    host_agreement_version: snapshot.policyVersion === POLICY_VERSION ? HOST_AGREEMENT_VERSION : "1.9",
    departed_early_on: state.booking.departed_early_on,
    check_in_time: "15:00",
    check_out_time: "11:00",
    check_in_until: null,
    refunded_cents: state.refunded.roomPriceCents + state.refunded.touristTaxCents,
    unsettled_refunds: state.notThroughCents > 0 ? 1 : 0,
    rooms: state.rooms.map((r, i) => ({
      room_name: `Double ${i + 1}`,
      rate_plan_name: "Standard",
      cancellation_tier: snapshot.tier,
      check_in_at: snapshot.checkInAt.toISOString(),
      full_refund_until: snapshot.fullRefundUntil?.toISOString() ?? null,
      policy_version: snapshot.policyVersion,
      keeps_unstayed_tax: nights.some((n) => (n.unstayedTaxCents ?? 0) > 0),
      cancelled_at: r.cancelledAt?.toISOString() ?? null,
      adults: 2,
      children: 0,
      total_nights: nights.length,
      stay_total_cents: r.nights.reduce((s, n) => s + n.priceCents, 0),
      pay_at_property_cents: 0,
    })),
  };
  return { row, state };
}
