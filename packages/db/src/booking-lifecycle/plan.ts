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

/** An amount split into room price and tourist tax, cents. */
export type RefundParts = { roomPriceCents: number; touristTaxCents: number };

/** One reserved room as the lifecycle sees it. Every amount is in cents. */
export type RoomState = {
  reservationId: string;
  snapshot: PolicySnapshot;
  nights: NightValue[];
  cancelledAt: Date | null;
  /** Who cancelled it, as its refund says; left out when nothing was refunded for it. */
  cancelledBy?: "guest" | "host";
  /** The tourist tax its recorded early departure came to, before any cap, as its refund says; left out without one. */
  earlyDepartureTaxCents?: number;
  /** Refunded on this room so far, cents. */
  refunded: RefundParts;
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

/** What a room's guest paid, cents: every night's price, and its tourist tax. */
export function roomPaidParts(room: Pick<RoomState, "nights">): RefundParts {
  return {
    roomPriceCents: room.nights.reduce((sum, n) => sum + n.priceCents, 0),
    touristTaxCents: room.nights.reduce((sum, n) => sum + (n.touristTaxCents ?? 0), 0),
  };
}

/** What a room's guest paid in all, cents. */
export function roomPaidCents(room: Pick<RoomState, "nights">): number {
  const paid = roomPaidParts(room);
  return paid.roomPriceCents + paid.touristTaxCents;
}

/**
 * `want`, capped by every one of `lefts`: each part by what is left of it, and
 * both together by what is left in all. One part of a `left` may be negative:
 * an older refund of tourist tax was recorded as room price, and its excess
 * comes off the other part. Tourist tax first: it is never the host's money to
 * keep.
 */
function fit(want: RefundParts, lefts: RefundParts[]): RefundParts {
  const total = Math.min(...lefts.map((l) => Math.max(0, l.roomPriceCents + l.touristTaxCents)));
  const touristTaxCents = Math.min(want.touristTaxCents, total, ...lefts.map((l) => Math.max(0, l.touristTaxCents)));
  const roomPriceCents = Math.min(want.roomPriceCents, total - touristTaxCents, ...lefts.map((l) => Math.max(0, l.roomPriceCents)));
  return { roomPriceCents, touristTaxCents };
}

/**
 * What can still be refunded, per part, as `fit` caps it. More room price
 * refunded than was paid (tourist tax counted as room price, before the two
 * were kept apart) comes off the tax, so the two parts always add up to what
 * is left on the booking.
 */
export function refundLeft(paid: RefundParts, refunded: RefundParts): RefundParts {
  const left = minusParts(paid, refunded);
  const total = Math.max(0, left.roomPriceCents + left.touristTaxCents);
  return {
    roomPriceCents: Math.min(Math.max(0, left.roomPriceCents), total),
    touristTaxCents: Math.min(Math.max(0, left.touristTaxCents), total),
  };
}

export const minusParts = (a: RefundParts, b: RefundParts): RefundParts => ({
  roomPriceCents: a.roomPriceCents - b.roomPriceCents,
  touristTaxCents: a.touristTaxCents - b.touristTaxCents,
});

const sumCents = (rooms: PlannedRefund[]) => rooms.reduce((sum, r) => sum + r.refund.totalCents, 0);

/**
 * Cap each room at what is left on it AND, room by room, at what is left on
 * the whole booking: goodwill refunds belong to no room, so a per-room cap
 * alone would let goodwill-then-cancel refund more than was paid.
 *
 * `taxAlreadyBackCents` is tourist tax the booking already refunded outside
 * any room: it comes off the tax owed, room by room, until it is used up.
 */
function cappedAll(
  /** `roomPriceBackCents`: the part of the room's owed room price the booking already refunded. */
  items: { room: RoomState; reason: RefundReason; result: RefundResult; roomPriceBackCents?: number }[],
  bookingLeft: RefundParts | undefined,
  taxAlreadyBackCents = 0,
): PlannedRefund[] {
  let left = bookingLeft;
  let taxBack = taxAlreadyBackCents;
  return items.map(({ room, reason, result, roomPriceBackCents = 0 }) => {
    const { accommodationCents, touristTaxCents } = result.refund;
    const settled = Math.min(touristTaxCents, taxBack);
    taxBack -= settled;
    const roomLeft = minusParts(roomPaidParts(room), room.refunded);
    const refund = fit(
      { roomPriceCents: accommodationCents - roomPriceBackCents, touristTaxCents: touristTaxCents - settled },
      left ? [roomLeft, left] : [roomLeft],
    );
    left = left && minusParts(left, refund);
    return {
      reservationId: room.reservationId,
      reason,
      result,
      refund: {
        accommodationCents: refund.roomPriceCents,
        touristTaxCents: refund.touristTaxCents,
        totalCents: refund.roomPriceCents + refund.touristTaxCents,
      },
    };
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
  /** What is left unrefunded on the whole booking: paid less refunded, per part. */
  bookingLeft?: RefundParts;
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
    i.bookingLeft,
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
 * below what a room's own rules require (rooms booked under rev. 3 refund their
 * nights after the next 7), less the room price the booking already refunded.
 * Left out = that minimum. `range` is what the hotel
 * can choose from, for the whole booking.
 */
export function planEarlyDeparture(i: {
  rooms: RoomState[];
  lastNightStayed: string;
  roomRefundCents?: number;
  /** What is left unrefunded on the whole booking: paid less refunded, per part. */
  bookingLeft?: RefundParts;
  /** Tourist tax already refunded on the booking, not on a room, cents. */
  taxAlreadyBackCents?: number;
  /** Room price already refunded on the booking, not on a room, cents. */
  roomPriceAlreadyBackCents?: number;
}): Planned<{ rooms: PlannedRefund[]; totalCents: number; range: { minCents: number; maxCents: number } }> {
  const active = i.rooms.filter((r) => !r.cancelledAt);
  const stayNights = active[0]?.nights.map((n) => n.date) ?? [];
  const index = stayNights.indexOf(i.lastNightStayed);
  if (index < 0 || index >= stayNights.length - 1) return { ok: false, error: "not_allowed" };
  if (i.roomRefundCents !== undefined && !Number.isSafeInteger(i.roomRefundCents)) return { ok: false, error: "invalid_amount" };

  const ranges = active.map((room) => earlyDepartureRange(room.snapshot, room.nights, i.lastNightStayed));
  const required = ranges.reduce((sum, r) => sum + r.minCents, 0);
  // Only against what the rules require: a refund for something else doesn't limit what the hotel may choose on top.
  let back = Math.min(Math.max(0, i.roomPriceAlreadyBackCents ?? 0), required);
  const range = {
    minCents: required - back,
    maxCents: ranges.reduce((sum, r) => sum + r.maxCents, 0) - back,
  };
  // What the hotel adds on top of the rooms' minimums, room by room.
  let extra = Math.max(0, (i.roomRefundCents ?? range.minCents) - range.minCents);

  const rooms = cappedAll(
    active.map((room, n) => {
      const add = Math.min(extra, ranges[n].maxCents - ranges[n].minCents);
      extra -= add;
      const roomPriceBackCents = Math.min(back, ranges[n].minCents);
      back -= roomPriceBackCents;
      return {
        room,
        roomPriceBackCents,
        reason: "early_departure" as const,
        result: calculateRefund(room.snapshot, room.nights, {
          kind: "early_departure",
          lastNightStayed: i.lastNightStayed,
          roomRefundCents: ranges[n].minCents + add,
        }),
      };
    }),
    i.bookingLeft,
    i.taxAlreadyBackCents,
  );
  return { ok: true, rooms, totalCents: sumCents(rooms), range };
}

/**
 * The guest never came (Annex B B.5.1). The room price is kept; each room's
 * tourist tax goes back, except what its town charges on nights paid for but
 * not stayed. Rooms booked under rev. 3 get nothing back. Rooms with nothing
 * to refund are in the plan with 0 and are not written.
 */
export function planNoShow(i: { rooms: RoomState[]; bookingLeft?: RefundParts; taxAlreadyBackCents?: number }): {
  rooms: PlannedRefund[];
  totalCents: number;
} {
  const rooms = cappedAll(
    i.rooms
      .filter((r) => !r.cancelledAt)
      .map((room) => ({ room, reason: "no_show" as const, result: calculateRefund(room.snapshot, room.nights, { kind: "no_show" }) })),
    i.bookingLeft,
    i.taxAlreadyBackCents,
  );
  return { rooms, totalCents: sumCents(rooms) };
}

/**
 * A goodwill refund (Path A, the host's choice): room price up to what is left
 * of it, and all tourist tax that is left, or none. Nobody types a tax amount:
 * what a guest owes in tax follows the town's rules, not the hotel. In cents.
 *
 * `roomPriceCents` comes from the client. It must be a whole number of cents,
 * and the comparison at the end is written so NaN fails it: `NaN <= 0` is
 * false, so a `<= 0` guard would let NaN through to the refund row.
 */
export function planGoodwill(i: {
  left: RefundParts;
  roomPriceCents: number;
  touristTax: boolean;
}): Planned<{ refund: RefundParts }> {
  if (!Number.isSafeInteger(i.roomPriceCents) || i.roomPriceCents < 0) return { ok: false, error: "invalid_amount" };
  const refund = fit(
    { roomPriceCents: i.roomPriceCents, touristTaxCents: i.touristTax ? Math.max(0, i.left.touristTaxCents) : 0 },
    [i.left],
  );
  if (!(refund.roomPriceCents + refund.touristTaxCents > 0)) return { ok: false, error: "nothing_to_refund" };
  return { ok: true, refund };
}
