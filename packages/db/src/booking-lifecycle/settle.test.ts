import { describe, expect, test } from "bun:test";
import { buildPolicySnapshot, POLICY_VERSION, type NightValue } from "@openbookings/pricing";
import type { BookingState } from "./index";
import type { RefundParts, RoomState } from "./plan";
import { settle, type SettleState, type Situation } from "./settle";

const REV3 = "annex-b-2026-10-30-rev3";
const parts = (roomPriceCents: number, touristTaxCents: number): RefundParts => ({ roomPriceCents, touristTaxCents });

/** After OB-9BF6-209D: 14 to 18 December 2026, two rooms, €295.00 and €17.70 tax a night each. */
function room(id: string, extra: Partial<RoomState> & { policyVersion?: string; unstayedTaxCents?: number } = {}): RoomState {
  const { policyVersion = REV3, unstayedTaxCents, ...rest } = extra;
  const nights: NightValue[] = ["14", "15", "16", "17"].map((d) => ({
    date: `2026-12-${d}`,
    priceCents: 29_500,
    touristTaxCents: 1_770,
    ...(unstayedTaxCents === undefined ? {} : { unstayedTaxCents }),
  }));
  return {
    reservationId: id,
    snapshot: {
      ...buildPolicySnapshot({
        tier: "flex",
        timeZone: "Europe/Amsterdam",
        checkInTime: "15:00",
        arrivalDate: "2026-12-14",
        confirmedAt: new Date("2026-11-01T10:00:00Z"),
      }),
      policyVersion,
    },
    nights,
    cancelledAt: null,
    refunded: parts(0, 0),
    ...rest,
  };
}

function booking(rooms: RoomState[], extra: { status?: BookingState["booking"]["status"]; departed?: string; onBooking?: RefundParts; actions?: SettleState["actions"] } = {}): SettleState {
  const onBooking = extra.onBooking ?? parts(0, 0);
  return {
    booking: { status: extra.status ?? "confirmed", departed_early_on: extra.departed ?? null },
    rooms,
    actions: extra.actions ?? ["cancel", "goodwill_refund"],
    refunded: rooms.reduce(
      (sum, r) => parts(sum.roomPriceCents + r.refunded.roomPriceCents, sum.touristTaxCents + r.refunded.touristTaxCents),
      onBooking,
    ),
  };
}

const OLD = () => [room("a"), room("b")];
const NOW = (unstayedTaxCents?: number) => [
  room("a", { policyVersion: POLICY_VERSION, unstayedTaxCents }),
  room("b", { policyVersion: POLICY_VERSION, unstayedTaxCents }),
];
const LEFT: Situation = { kind: "early_departure", lastNightStayed: "2026-12-15" };

function settled(state: SettleState, situation: Situation) {
  const s = settle(state, situation);
  if (!s.ok) throw new Error(s.error);
  return s;
}

describe("settle: left early", () => {
  test.each([["old terms", OLD()], ["current terms", NOW()]])("two nights early, %s", (_, rooms) => {
    const s = settled(booking(rooms), LEFT);
    expect(s.least).toEqual({ owed: parts(0, 7_080), already: parts(0, 0), toDo: parts(0, 7_080) });
    expect(s.most).toEqual({ owed: parts(118_000, 7_080), already: parts(0, 0), toDo: parts(118_000, 7_080) });
    expect(s.unusedNights).toEqual(["2026-12-16", "2026-12-17"]);
  });

  test("a town that taxes nights not stayed: the tax follows the room price", () => {
    const s = settled(booking(NOW(1_770)), LEFT);
    expect(s.least.toDo).toEqual(parts(0, 0));
    expect(s.most.toDo).toEqual(parts(118_000, 7_080));
  });

  test("tax that already went back isn't owed again", () => {
    const s = settled(booking(OLD(), { onBooking: parts(0, 7_080) }), LEFT);
    expect(s.least).toEqual({ owed: parts(0, 7_080), already: parts(0, 7_080), toDo: parts(0, 0) });
  });

  test("an earlier goodwill refund doesn't limit what the hotel may refund on top", () => {
    const s = settled(booking(OLD(), { onBooking: parts(50_000, 0) }), LEFT);
    expect(s.least).toEqual({ owed: parts(0, 7_080), already: parts(0, 0), toDo: parts(0, 7_080) });
    expect(s.most.toDo).toEqual(parts(118_000, 7_080));
  });

  test("everything already refunded in Stripe, which counts as room price: the tax is back too", () => {
    const s = settled(booking(NOW(), { onBooking: parts(250_160, 0) }), LEFT);
    expect(s.least).toEqual({ owed: parts(0, 7_080), already: parts(0, 7_080), toDo: parts(0, 0) });
  });

  test("recorded without room price in a town that taxes nights not stayed: no tax is due anymore", () => {
    const s = settled(booking(NOW(1_770), { status: "checked_in", departed: "2026-12-15" }), LEFT);
    expect([s.least.toDo, s.most.owed.touristTaxCents]).toEqual([parts(0, 0), 0]);
  });

  test("recorded after a goodwill refund that capped the room price: the tax is what the refund says", () => {
    const [a, b] = NOW(1_770);
    const rooms = [{ ...a!, refunded: parts(18_000, 3_540), earlyDepartureTaxCents: 3_540 }, { ...b!, refunded: parts(0, 3_540), earlyDepartureTaxCents: 3_540 }];
    const s = settled(booking(rooms, { status: "checked_in", departed: "2026-12-15", onBooking: parts(218_000, 0) }), LEFT);
    expect(s.most).toMatchObject({ owed: { touristTaxCents: 7_080 }, already: { touristTaxCents: 7_080 }, toDo: { touristTaxCents: 0 } });
  });

  test("already recorded and refunded: nothing left, and the recorded night wins", () => {
    const rooms = OLD().map((r) => ({ ...r, refunded: parts(59_000, 3_540) }));
    const s = settled(booking(rooms, { status: "checked_in", departed: "2026-12-15" }), { kind: "early_departure", lastNightStayed: "2026-12-14" });
    expect(s.most.already).toEqual(s.most.owed);
    expect(s.most.toDo).toEqual(parts(0, 0));
    expect(s.unusedNights).toEqual(["2026-12-16", "2026-12-17"]);
  });

  test("a room cancelled and refunded earlier doesn't count", () => {
    const gone = room("a", { cancelledAt: new Date("2026-12-01T10:00:00Z"), cancelledBy: "guest", refunded: parts(118_000, 7_080) });
    const s = settled(booking([gone, room("b")]), LEFT);
    expect(s.most.already).toEqual(parts(0, 0));
    expect(s.most.toDo).toEqual(parts(59_000, 3_540));
  });

  test.each(["2026-12-17", "2026-12-20"])("last night %s is no early departure", (lastNightStayed) => {
    expect(settle(booking(OLD()), { kind: "early_departure", lastNightStayed })).toEqual({ ok: false, error: "not_allowed" });
  });
});

describe("settle: no-show", () => {
  test("current terms give the tax back, the old ones nothing", () => {
    expect(settled(booking(NOW()), { kind: "no_show" }).least.toDo).toEqual(parts(0, 14_160));
    expect(settled(booking(OLD()), { kind: "no_show" }).least.toDo).toEqual(parts(0, 0));
  });

  test("not once it can't be marked anymore", () => {
    expect(settle(booking(NOW(), { actions: ["record_early_departure", "goodwill_refund"] }), { kind: "no_show" })).toEqual({ ok: false, error: "not_allowed" });
    expect(settle(booking(NOW(), { actions: ["mark_no_show"] }), { kind: "no_show" }).ok).toBe(true);
  });

  test("everything already refunded in Stripe: nothing left to do", () => {
    const s = settled(booking(NOW(), { onBooking: parts(250_160, 0) }), { kind: "no_show" });
    expect(s.least).toEqual({ owed: parts(0, 14_160), already: parts(0, 14_160), toDo: parts(0, 0) });
  });

  test("not for guests who arrived", () => {
    expect(settle(booking(NOW(), { status: "checked_in" }), { kind: "no_show" })).toEqual({ ok: false, error: "not_allowed" });
    expect(settle(booking(NOW(), { departed: "2026-12-15" }), { kind: "no_show" })).toEqual({ ok: false, error: "not_allowed" });
  });
});

describe("settle: cancellation", () => {
  const deadline = OLD()[0]!.snapshot.fullRefundUntil!.getTime();

  test("a guest, one minute before and after the deadline", () => {
    const at = (ms: number): Situation => ({ kind: "guest_cancellation", at: new Date(ms) });
    expect(settled(booking(OLD()), at(deadline - 60_000)).least.toDo).toEqual(parts(236_000, 14_160));
    expect(settled(booking(OLD()), at(deadline + 60_000)).least.toDo).toEqual(parts(0, 14_160));
  });

  test("a guest can't cancel once check-in has begun", () => {
    const at = OLD()[0]!.snapshot.checkInAt;
    expect(settle(booking(OLD()), { kind: "guest_cancellation", at })).toEqual({ ok: false, error: "not_allowed" });
  });

  test("the hotel, after tax went back", () => {
    const s = settled(booking(OLD(), { onBooking: parts(0, 7_080) }), { kind: "host_cancellation" });
    expect(s.least.toDo).toEqual(parts(236_000, 7_080));
  });

  test("one room cancelled late and €500 given back: the other room still goes back whole", () => {
    const gone = room("a", { cancelledAt: new Date(deadline + 60_000), cancelledBy: "guest", refunded: parts(0, 7_080) });
    const s = settled(booking([gone, room("b")], { onBooking: parts(50_000, 0) }), { kind: "host_cancellation" });
    expect(s.least).toEqual({ owed: parts(118_000, 7_080), already: parts(0, 0), toDo: parts(118_000, 7_080) });
  });

  test("the hotel can't cancel a stay that is over", () => {
    expect(settle(booking(OLD(), { actions: ["goodwill_refund"] }), { kind: "host_cancellation" })).toEqual({ ok: false, error: "not_allowed" });
  });

  test("already cancelled: each room by who cancelled it and when, whatever was asked", () => {
    const early = new Date(deadline - 86_400_000);
    const late = new Date(deadline + 60_000);
    const rooms = [
      room("a", { cancelledAt: late, cancelledBy: "guest", refunded: parts(0, 7_080) }),
      room("b", { cancelledAt: late, cancelledBy: "host", refunded: parts(118_000, 7_080) }),
    ];
    const mixed = settled(booking(rooms, { status: "cancelled" }), { kind: "host_cancellation" });
    expect(mixed.least).toEqual({ owed: parts(118_000, 14_160), already: parts(118_000, 14_160), toDo: parts(0, 0) });

    const inTime = OLD().map((r) => ({ ...r, cancelledAt: early, cancelledBy: "guest" as const, refunded: parts(118_000, 7_080) }));
    const s = settled(booking(inTime, { status: "cancelled" }), LEFT);
    expect(s.least).toEqual({ owed: parts(236_000, 14_160), already: parts(236_000, 14_160), toDo: parts(0, 0) });
    expect(s.unusedNights).toEqual([]);
  });

  test("cancelled by a forced edit, without a moment: no calculation", () => {
    expect(settle(booking(OLD(), { status: "cancelled" }), LEFT)).toEqual({ ok: false, error: "no_terms" });
  });
});

describe("settle: a refund the hotel chooses", () => {
  test("tax ticked", () => {
    const s = settled(booking(OLD()), { kind: "goodwill", roomPriceCents: 0, touristTax: true });
    expect(s.least.toDo).toEqual(parts(0, 14_160));
    expect(s.left).toEqual(parts(236_000, 0));
  });

  test("an amount of room price", () => {
    const s = settled(booking(OLD(), { status: "no_show" }), { kind: "goodwill", roomPriceCents: 50_000, touristTax: false });
    expect(s.least.toDo).toEqual(parts(50_000, 0));
    expect(s.left).toEqual(parts(186_000, 14_160));
  });
});

test("no rooms with stored terms: no calculation", () => {
  expect(settle(booking([]), LEFT)).toEqual({ ok: false, error: "no_terms" });
});
