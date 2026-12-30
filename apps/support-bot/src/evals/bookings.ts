import type { RefundParts, RoomState } from "@openbookings/db/booking-lifecycle";
import { buildPolicySnapshot, POLICY_VERSION, type CancellationTier, type NightValue } from "@openbookings/pricing";
import type { CalculatorState } from "../host/calculator";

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
