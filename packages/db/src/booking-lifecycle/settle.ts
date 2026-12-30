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
    }
  | { ok: false; error: PlanError | "no_terms" };

export type SettleState = {
  booking: Pick<BookingState["booking"], "status" | "departed_early_on">;
  rooms: RoomState[];
  refunded: RefundParts;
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
    return { ok: true, least: one, most: one, left: minusParts(left, plan.refund), unusedNights: [] };
  }

  const cancelled = booking.status === "cancelled";
  const counted = cancelled ? rooms : rooms.filter((r) => !r.cancelledAt);
  if (counted.length === 0) return no("no_terms");
  // Refunds on these rooms, and those that belong to no room.
  const onAllRooms = sum(rooms.map((r) => r.refunded));
  const already = sum([minusParts(state.refunded, onAllRooms), ...counted.map((r) => r.refunded)]);
  const settlement = (owed: RefundParts): Settlement => ({
    owed,
    already,
    toDo: {
      roomPriceCents: Math.min(Math.max(0, owed.roomPriceCents - already.roomPriceCents), left.roomPriceCents),
      touristTaxCents: Math.min(Math.max(0, owed.touristTaxCents - already.touristTaxCents), left.touristTaxCents),
    },
  });
  const same = (owed: RefundParts): Settled => ({ ok: true, least: settlement(owed), most: settlement(owed), left, unusedNights: [] });
  const cancelling = (room: RoomState, actor: "guest" | "host", now: Date) => {
    const plan = planCancellation({ rooms: [{ ...fresh(room), cancelledAt: null }], reservationIds: null, actor, now });
    return plan.ok ? planned(plan.rooms) : NONE;
  };

  // What happened to the booking decides, not what was asked.
  if (cancelled) {
    if (rooms.some((r) => !r.cancelledAt)) return no("no_terms");
    // A room without its own refund was cancelled when nothing was owed or left: the guest's terms say as much.
    return same(sum(rooms.map((r) => cancelling(r, r.cancelledBy ?? "guest", r.cancelledAt!))));
  }
  const leftEarly = booking.departed_early_on !== null;
  const arrived = leftEarly || booking.status === "checked_in" || booking.status === "completed";

  switch (situation.kind) {
    case "early_departure": {
      if (booking.status === "no_show") return no("not_allowed");
      const lastNightStayed = booking.departed_early_on ?? situation.lastNightStayed;
      const plan = (roomRefundCents?: number) => planEarlyDeparture({ rooms: counted.map(fresh), lastNightStayed, roomRefundCents });
      const least = plan();
      if (!least.ok) return least;
      const most = plan(least.range.maxCents);
      if (!most.ok) return most;
      return {
        ok: true,
        least: settlement(planned(least.rooms)),
        most: settlement(planned(most.rooms)),
        left,
        unusedNights: counted[0]!.nights.map((n) => n.date).filter((d) => d > lastNightStayed),
      };
    }
    case "no_show":
      if (arrived) return no("not_allowed");
      return same(planned(planNoShow({ rooms: counted.map(fresh) }).rooms));
    case "guest_cancellation":
      if (arrived || booking.status === "no_show" || counted.some((r) => situation.at >= r.snapshot.checkInAt)) return no("not_allowed");
      return same(sum(counted.map((r) => cancelling(r, "guest", situation.at))));
    case "host_cancellation":
      if (arrived || booking.status === "no_show") return no("not_allowed");
      return same(sum(counted.map((r) => cancelling(r, "host", new Date(0)))));
  }
}
