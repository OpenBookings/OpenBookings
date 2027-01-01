import { describe, expect, test } from "bun:test";
import { fakeBooking, NINE_B, NINE_B_COMMISSION, NINE_B_NOW } from "../evals/bookings";
import type { HandoffLanguage } from "../handoff-message";
import { statedAmounts } from "../reply-check";
import { calculate, type CalculatorState } from "./calculator";
import { dateSpan } from "./fact-lines";
import type { CalculateArgs } from "./situation";

const NOW = new Date("2026-12-30T10:00:00Z");
const run = (state: CalculatorState, args: Partial<CalculateArgs>, language: HandoffLanguage = "en", now = NOW, commission = NINE_B_COMMISSION) =>
  calculate(state, commission, { booking_reference: "OB-9BF6-209D", situation: "left_early", whole_booking: true, ...args }, language, now);
function lines(...a: Parameters<typeof run>): string[] {
  const r = run(...a);
  if (!r.ok) throw new Error(r.error);
  return r.lines.map((l) => l.text);
}
const LEFT = { left_on: "2026-12-16" };
const tax = (cents: number) => ({ onBooking: { roomPriceCents: 0, touristTaxCents: cents } });

describe("left early", () => {
  test("OB-9BF6-209D, two nights early", () => {
    expect(lines(NINE_B(), LEFT)).toEqual([
      "Room price: you don't have to refund it. The 2 nights not stayed (16 and 17 December) cost €1,180.00.",
      "Tourist tax: refund €70.80 for the 2 nights not stayed.",
      "Commission: you get back the same share as the room price you refund: €0.00 if you refund none of it, €53.10 if you refund all of the nights not stayed.",
    ]);
  });

  test("one night", () => {
    expect(lines(NINE_B(), { nights_not_stayed: 1 }).slice(0, 2)).toEqual([
      "Room price: you don't have to refund it. The night not stayed (17 December) costs €590.00.",
      "Tourist tax: refund €35.40 for the night not stayed.",
    ]);
  });

  test("the tax already went back", () => {
    expect(lines(fakeBooking(tax(7_080)), LEFT)[1]).toBe(
      "Tourist tax: refund €70.80 for the 2 nights not stayed. Already refunded: €70.80. Still to refund: €0.00.",
    );
  });

  test("recorded and all of it refunded", () => {
    const refunded = { roomPriceCents: 59_000, touristTaxCents: 3_540 };
    expect(lines(fakeBooking({ status: "checked_in", departed: "2026-12-15", room: [{ refunded }, { refunded }] }), LEFT)).toEqual([
      "Room price: you don't have to refund it. The 2 nights not stayed (16 and 17 December) cost €1,180.00. Already refunded: €1,180.00.",
      "Tourist tax: refund €70.80 for the 2 nights not stayed. Already refunded: €70.80. Still to refund: €0.00.",
      "Commission: you get back €53.10, the same share as the room price refunded. For the refunds so far, you get back €53.10.",
    ]);
  });

  test("old rules, more than seven nights early: a minimum", () => {
    const long = fakeBooking({ nights: 14, rooms: 1, priceCents: 10_000, taxCents: 300 });
    expect(lines(long, { nights_not_stayed: 9 }, "en", NOW, 6_300)).toEqual([
      "Room price: refund at least €200.00. The 9 nights not stayed (19 to 27 December) cost €900.00.",
      "Tourist tax: refund €27.00 for the 9 nights not stayed.",
      "Commission: you get back the same share as the room price you refund: €9.00 if you refund the minimum, €40.50 if you refund all of the nights not stayed.",
    ]);
  });

  test("a town that taxes nights not stayed", () => {
    expect(lines(NINE_B_NOW({ unstayedTaxCents: 1_770 }), LEFT)[1]).toBe(
      "Tourist tax: for the 2 nights not stayed, refund €0.00 if you keep the room price and €70.80 if you refund all of it.",
    );
  });
});

test("no-show and cancellation say which they are", () => {
  expect(lines(NINE_B_NOW(), { situation: "no_show" })).toEqual([
    "Room price (no-show): nothing goes back to the guest.",
    "Tourist tax (no-show): €141.60 goes back to the guest.",
    "Commission (no-show): you get back €0.00.",
  ]);
  const before = new Date("2026-12-01T10:00:00Z");
  expect(lines(NINE_B(), { situation: "guest_cancels" }, "en", before)[0]).toBe("Room price (guest cancels now): €2,360.00 goes back to the guest.");
  expect(lines(NINE_B(), { situation: "hotel_cancels" }, "en", before)[2]).toBe("Commission (you cancel): you get back €106.20.");
  const refunded = { roomPriceCents: 0, touristTaxCents: 7_080 };
  const late = { cancelledAt: new Date("2026-12-14T08:00:00Z"), cancelledBy: "guest" as const, refunded };
  expect(lines(fakeBooking({ status: "cancelled", room: [late, late] }), { situation: "hotel_cancels" })).toEqual([
    "Room price (booking cancelled): nothing goes back to the guest.",
    "Tourist tax (booking cancelled): €141.60 goes back to the guest. Already refunded: €141.60. Still to refund: €0.00.",
    "Commission (booking cancelled): you get back €0.00.",
  ]);
});

test("a refund the hotel chooses", () => {
  expect(lines(NINE_B(), { situation: "refund_amount", room_price: "500" })).toEqual([
    "This refund: room price €500.00, tourist tax €0.00.",
    "Commission: you get back €22.50.",
    "After this you can still refund: room price €1,860.00, tourist tax €141.60.",
  ]);
  expect(lines(NINE_B(), { situation: "refund_amount", room_price: "3000" })[0]).toBe(
    "This refund: room price €2,360.00, tourist tax €0.00. More than that isn't left to refund.",
  );
});

test("no situation: the plain facts, and what is odd about the refunds", () => {
  expect(lines(NINE_B(), { situation: "none" })).toEqual([
    "Room price per night: 14 to 17 December €590.00.",
    "Commission on this booking: €106.20 (4.5% of the room price).",
    "Refunded so far: room price €0.00, tourist tax €0.00.",
  ]);
  const odd = fakeBooking({ priceCents: [10_000, 10_000, 12_000, 12_000], rooms: 1, inStripeCents: 5_000, notThroughCents: 1_770, ...tax(1_770) });
  expect(lines(odd, { situation: "none" }, "en", NOW, 1_999)).toEqual([
    "Room price per night: 14 and 15 December €100.00, 16 and 17 December €120.00.",
    "Commission on this booking: €19.99.",
    "Refunded so far: room price €50.00, tourist tax €17.70.",
    "€50.00 was refunded in Stripe itself. That returns no commission.",
    "€17.70 of the refunds hasn't reached the guest yet.",
  ]);
});

test("before check-in time there is no refund to work out that keeps the booking", () => {
  const upcoming = fakeBooking({ status: "confirmed" });
  const refund = { situation: "refund_amount" as const, room_price: "50" };
  expect(run(upcoming, refund, "en", new Date("2026-12-13T10:00:00Z"))).toEqual({ ok: false, error: "not_allowed" });
  expect(run(upcoming, refund, "en", new Date("2026-12-14T14:00:00Z")).ok).toBe(true);
});

describe("after other refunds", () => {
  const goodwill = { onBooking: { roomPriceCents: 50_000, touristTaxCents: 0 } };

  test("left early after €500: what more can go back, and what went back before", () => {
    expect(lines(NINE_B_NOW(goodwill), LEFT)).toEqual([
      "Room price: you don't have to refund it. The 2 nights not stayed (16 and 17 December) cost €1,180.00.",
      "Tourist tax: refund €70.80 for the 2 nights not stayed.",
      "Commission: you get back the same share as the room price you refund: €0.00 if you refund no more of it, €53.10 if you refund all of the nights not stayed.",
      "Refunded so far: room price €500.00, tourist tax €0.00.",
    ]);
  });

  test("one room cancelled late, €500 given, and now the hotel cancels the other", () => {
    const gone = { cancelledAt: new Date("2026-12-14T08:00:00Z"), cancelledBy: "guest" as const, refunded: { roomPriceCents: 0, touristTaxCents: 7_080 } };
    expect(lines(NINE_B_NOW({ ...goodwill, room: [gone] }), { situation: "hotel_cancels" })).toEqual([
      "Room price (you cancel): €1,180.00 goes back to the guest.",
      "Tourist tax (you cancel): €70.80 goes back to the guest.",
      "Commission (you cancel): you get back €53.10.",
      "Refunded so far: room price €500.00, tourist tax €70.80.",
    ]);
  });

  test("everything refunded in Stripe: the tax isn't due anymore", () => {
    expect(lines(NINE_B_NOW({ inStripeCents: 250_160 }), LEFT)[1]).toBe(
      "Tourist tax: refund €70.80 for the 2 nights not stayed. Already refunded: €70.80. Still to refund: €0.00.",
    );
  });
});

test("what it doesn't calculate", () => {
  expect(run(fakeBooking({ notThroughCents: 100 }), LEFT)).toEqual({ ok: false, error: "not_through" });
  expect(run(fakeBooking({ actions: ["record_early_departure", "goodwill_refund"] }), { situation: "hotel_cancels" })).toEqual({ ok: false, error: "not_allowed" });
  expect(run(NINE_B(), { ...LEFT, whole_booking: false })).toEqual({ ok: false, error: "part_of_booking" });
  expect(run({ ...NINE_B(), rooms: [] }, LEFT)).toEqual({ ok: false, error: "no_terms" });
  expect(run({ ...NINE_B(), rulesKnown: false }, LEFT)).toEqual({ ok: false, error: "no_terms" });
  expect(run(fakeBooking({ disputeLost: true }), LEFT)).toEqual({ ok: false, error: "dispute" });
  expect(run(fakeBooking({ status: "checked_in" }), { situation: "no_show" })).toEqual({ ok: false, error: "not_allowed" });
});

describe("other languages say the same", () => {
  const cases: [string, CalculatorState, Partial<CalculateArgs>][] = [
    ["left early", NINE_B(), LEFT],
    ["one night", NINE_B(), { nights_not_stayed: 1 }],
    ["a minimum", fakeBooking({ nights: 14 }), { nights_not_stayed: 9 }],
    ["tax follows the room", NINE_B_NOW({ unstayedTaxCents: 1_000 }), LEFT],
    ["no tax owed", NINE_B_NOW({ taxCents: 0 }), LEFT],
    ["no-show", NINE_B_NOW(tax(7_080)), { situation: "no_show" }],
    ["a refund", NINE_B(), { situation: "refund_amount", room_price: "3000" }],
    ["plain facts", fakeBooking({ inStripeCents: 5_000, notThroughCents: 100 }), { situation: "none" }],
  ];
  for (const language of ["nl", "de", "fr"] as const) {
    test.each(cases)(`${language}: %s`, (_, state, args) => {
      const en = run(state, args);
      const other = run(state, args, language);
      if (!en.ok || !other.ok) throw new Error("no calculation");
      expect(other.lines.map((l) => l.id)).toEqual(en.lines.map((l) => l.id));
      expect(other.lines.map((l) => statedAmounts(l.text))).toEqual(en.lines.map((l) => statedAmounts(l.text)));
      expect(other.lines.map((l) => l.text)).not.toEqual(en.lines.map((l) => l.text));
    });
  }

  test("Dutch and German, in full", () => {
    const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");
    expect(lines(NINE_B(), LEFT, "nl").map(plain).slice(0, 2)).toEqual([
      "Kamerprijs: je hoeft die niet terug te betalen. De 2 niet verbleven nachten (16 en 17 december) kosten € 1.180,00.",
      "Toeristenbelasting: betaal € 70,80 terug voor de 2 niet verbleven nachten.",
    ]);
    expect(plain(lines(NINE_B(), LEFT, "de")[0]!)).toBe(
      "Zimmerpreis: Sie müssen ihn nicht erstatten. Die 2 nicht genutzten Nächte (16. und 17. Dezember) kosten 1.180,00 €.",
    );
  });
});

test("dates over a month's end", () => {
  expect(dateSpan(["2026-12-31", "2027-01-01"], "en")).toBe("31 December and 1 January");
  expect(dateSpan(["2026-12-30", "2026-12-31", "2027-01-01"], "nl")).toBe("30 december tot en met 1 januari");
});
