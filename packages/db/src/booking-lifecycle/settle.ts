/**
 * What a situation comes to on a booking: owed in all, already refunded, and
 * still to do. For telling people, never for moving money: the actions in
 * `index.ts` plan their own refunds, from the same functions as here.
 */
import type { BookingState } from "./index";
import {
  minusParts,
  planCancellation,
  planEarlyDeparture,
  planGoodwill,
  planNoShow,
  refundLeft,
  roomPaidParts,
  type PlanError,
  type PlannedRefund,
  type RefundParts,
  type RoomState,
} from "./plan";

export type Situation =
  | { kind: "early_departure"; lastNightStayed: string }
  | { kind: "no_show" }
  | { kind: "guest_cancellation"; at: Date }
  | { kind: "host_cancellation" }
  | { kind: "goodwill"; roomPriceCents: number; touristTax: boolean };

/** `toDo` is what the action would refund now; `already` is the part of `owed` that went back before. */
export type Settlement = { owed: RefundParts; already: RefundParts; toDo: RefundParts };

export type Settled =
  | {
      ok: true;
      /** The hotel refunds no more than it must. */
      least: Settlement;
      /** The hotel refunds every night not stayed. The same as `least` for everything but leaving early. */
      most: Settlement;
      /** What can still be refunded on the booking: now, or after a goodwill refund. */
      left: RefundParts;
      /** The nights paid for and not stayed; only for leaving early. */
      unusedNights: string[];
      /** It already happened: the booking is cancelled, a no-show, or the departure is recorded. */
      recorded: boolean;
    }
  | { ok: false; error: PlanError | "no_terms" };

export type SettleState = {
  booking: Pick<BookingState["booking"], "status" | "departed_early_on">;
  rooms: RoomState[];
  refunded: RefundParts;
  actions: BookingState["actions"];
};

const sum = (parts: RefundParts[]): RefundParts => ({
  roomPriceCents: parts.reduce((s, p) => s + p.roomPriceCents, 0),
  touristTaxCents: parts.reduce((s, p) => s + p.touristTaxCents, 0),
});

const planned = (rooms: PlannedRefund[]): RefundParts =>
  sum(rooms.map((r) => ({ roomPriceCents: r.refund.accommodationCents, touristTaxCents: r.refund.touristTaxCents })));

const NONE: RefundParts = { roomPriceCents: 0, touristTaxCents: 0 };
/** As if nothing was refunded yet: then a plan is what is owed in all. */
const fresh = (room: RoomState): RoomState => ({ ...room, refunded: NONE });

export function settle(state: SettleState, situation: Situation): Settled {
  const { booking, rooms } = state;
  if (rooms.length === 0) return { ok: false, error: "no_terms" };
  const left = refundLeft(sum(rooms.map(roomPaidParts)), state.refunded);
  const no = (error: PlanError | "no_terms"): Settled => ({ ok: false, error });

  if (situation.kind === "goodwill") {
    const plan = planGoodwill({ left, roomPriceCents: situation.roomPriceCents, touristTax: situation.touristTax });
    if (!plan.ok) return plan;
    const one = { owed: plan.refund, already: NONE, toDo: plan.refund };
    return { ok: true, least: one, most: one, left: minusParts(left, plan.refund), unusedNights: [], recorded: false };
  }

  const cancelled = booking.status === "cancelled";
  const counted = cancelled ? rooms : rooms.filter((r) => !r.cancelledAt);
  if (counted.length === 0) return no("no_terms");
  // Refunds on these rooms, and those that belong to no room.
  const onAllRooms = sum(rooms.map((r) => r.refunded));
  const onBooking = minusParts(state.refunded, onAllRooms);
  const wentBack = sum([onBooking, ...counted.map((r) => r.refunded)]);
  /** What the actions in `index.ts` pass their plan, so `toDo` is what they would refund. */
  const now = {
    bookingLeft: minusParts(sum(rooms.map(roomPaidParts)), state.refunded),
    taxAlreadyBackCents: onBooking.touristTaxCents,
    roomPriceAlreadyBackCents: onBooking.roomPriceCents,
  };
  const open = (owed: RefundParts, toDo: RefundParts): Settlement => ({ owed, already: minusParts(owed, toDo), toDo });
  /** After the fact there is no action left that refunds it: what is short of `owed` can only be a goodwill refund. */
  const recorded = (owed: RefundParts): Settlement => {
    const part = (key: keyof RefundParts) => Math.min(Math.max(0, owed[key] - wentBack[key]), left[key]);
    const toDo = { roomPriceCents: part("roomPriceCents"), touristTaxCents: part("touristTaxCents") };
    // A refund made in Stripe counts as room price, so the tax can be back without a trace of its own.
    const already = {
      roomPriceCents: Math.max(wentBack.roomPriceCents, owed.roomPriceCents - toDo.roomPriceCents),
      touristTaxCents: Math.max(wentBack.touristTaxCents, owed.touristTaxCents - toDo.touristTaxCents),
    };
    return { owed, already, toDo };
  };
  const same = (one: Settlement, isRecorded: boolean): Settled => ({ ok: true, least: one, most: one, left, unusedNights: [], recorded: isRecorded });
  const cancelling = (room: RoomState, actor: "guest" | "host", at: Date) => {
    const plan = planCancellation({ rooms: [{ ...fresh(room), cancelledAt: null }], reservationIds: null, actor, now: at });
    return plan.ok ? planned(plan.rooms) : NONE;
  };
  const cancelsNow = (actor: "guest" | "host", at: Date): Settled => {
    const plan = planCancellation({ rooms, reservationIds: null, actor, now: at, bookingLeft: now.bookingLeft });
    return plan.ok ? same(open(sum(counted.map((r) => cancelling(r, actor, at))), planned(plan.rooms)), false) : plan;
  };

  // What happened to the booking decides, not what was asked.
  if (cancelled) {
    if (rooms.some((r) => !r.cancelledAt)) return no("no_terms");
    // A room without its own refund was cancelled when nothing was owed or left: the guest's terms say as much.
    return same(recorded(sum(rooms.map((r) => cancelling(r, r.cancelledBy ?? "guest", r.cancelledAt!)))), true);
  }
  const leftEarly = booking.departed_early_on !== null;
  const arrived = leftEarly || booking.status === "checked_in" || booking.status === "completed";

  switch (situation.kind) {
    case "early_departure": {
      if (booking.status === "no_show") return no("not_allowed");
      const lastNightStayed = booking.departed_early_on ?? situation.lastNightStayed;
      const owes = (roomRefundCents?: number) => planEarlyDeparture({ rooms: counted.map(fresh), lastNightStayed, roomRefundCents });
      const least = owes();
      if (!least.ok) return least;
      const most = owes(least.range.maxCents);
      if (!most.ok) return most;
      const unusedNights = counted[0]!.nights.map((n) => n.date).filter((d) => d > lastNightStayed);
      const result = (a: Settlement, b: Settlement): Settled => ({ ok: true, least: a, most: b, left, unusedNights, recorded: leftEarly });
      if (leftEarly) {
        // The tax followed the room price the hotel chose then, which its refund keeps: what was
        // really refunded can be less, capped by earlier refunds. A later refund doesn't change it.
        const chosen = sum(counted.map((r) => r.refunded)).roomPriceCents;
        const then = owes(Math.min(Math.max(chosen, least.range.minCents), least.range.maxCents));
        if (!then.ok) return then;
        const touristTaxCents = counted.reduce((s, r, i) => s + (r.earlyDepartureTaxCents ?? then.rooms[i]!.refund.touristTaxCents), 0);
        return result(recorded({ ...planned(least.rooms), touristTaxCents }), recorded({ ...planned(most.rooms), touristTaxCents }));
      }
      const does = (roomRefundCents?: number) => planEarlyDeparture({ rooms, lastNightStayed, roomRefundCents, ...now });
      const leastNow = does();
      if (!leastNow.ok) return leastNow;
      const mostNow = does(leastNow.range.maxCents);
      if (!mostNow.ok) return mostNow;
      return result(open(planned(least.rooms), planned(leastNow.rooms)), open(planned(most.rooms), planned(mostNow.rooms)));
    }
    case "no_show": {
      if (arrived) return no("not_allowed");
      const owed = planned(planNoShow({ rooms: counted.map(fresh) }).rooms);
      if (booking.status === "no_show") return same(recorded(owed), true);
      // Before check-in it is a question about what if; once the stay and the deadline are over it can't be marked anymore.
      if (!state.actions.includes("cancel") && !state.actions.includes("mark_no_show")) return no("not_allowed");
      return same(open(owed, planned(planNoShow({ rooms, ...now }).rooms)), false);
    }
    case "guest_cancellation":
      if (arrived || booking.status === "no_show" || counted.some((r) => situation.at >= r.snapshot.checkInAt)) return no("not_allowed");
      return cancelsNow("guest", situation.at);
    case "host_cancellation":
      if (arrived || booking.status === "no_show" || !state.actions.includes("cancel")) return no("not_allowed");
      return cancelsNow("host", new Date(0));
  }
}
