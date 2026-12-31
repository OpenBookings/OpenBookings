import { describe, expect, test } from "bun:test";
import { toSituation, type CalculateArgs } from "./situation";

const NIGHTS = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"];
const NOW = new Date("2026-12-30T10:00:00Z");
const args = (a: Partial<CalculateArgs>): CalculateArgs => ({ booking_reference: "OB-9BF6-209D", situation: "left_early", whole_booking: true, ...a });
const read = (a: Partial<CalculateArgs>, nights = NIGHTS) => toSituation(args(a), nights, NOW);
const lastNight = (lastNightStayed: string) => ({ ok: true as const, situation: { kind: "early_departure" as const, lastNightStayed } });

describe("toSituation", () => {
  test("the day they left, the last night, and the nights not stayed mean the same", () => {
    expect(read({ left_on: "2026-12-16" })).toEqual(lastNight("2026-12-15"));
    expect(read({ last_night_stayed: "2026-12-15" })).toEqual(lastNight("2026-12-15"));
    expect(read({ nights_not_stayed: 2 })).toEqual(lastNight("2026-12-15"));
  });

  test("over New Year", () => {
    expect(read({ left_on: "2027-01-01" }, ["2026-12-30", "2026-12-31", "2027-01-01"])).toEqual(lastNight("2026-12-31"));
  });

  test.each<[string, Partial<CalculateArgs>]>([
    ["the arrival day", { left_on: "2026-12-14" }],
    ["the departure day", { left_on: "2026-12-18" }],
    ["two at once that disagree", { left_on: "2026-12-16", nights_not_stayed: 1 }],
    ["none", {}],
    ["no real date", { left_on: "2026-02-31" }],
    ["every night", { nights_not_stayed: 4 }],
  ])("bad_date: %s", (_, a) => expect(read(a)).toEqual({ ok: false, error: "bad_date" }));

  test("two at once that agree are fine", () => {
    expect(read({ left_on: "2026-12-16", nights_not_stayed: 2 })).toEqual(lastNight("2026-12-15"));
  });

  test("a refund: room price as written, tourist tax yes or no", () => {
    const refund = (roomPriceCents: number, touristTax: boolean) => ({ ok: true as const, situation: { kind: "goodwill" as const, roomPriceCents, touristTax } });
    expect(read({ situation: "refund_amount", room_price: "500" })).toEqual(refund(50_000, false));
    expect(read({ situation: "refund_amount", room_price: "70,80", refund_tourist_tax: true })).toEqual(refund(7_080, true));
    expect(read({ situation: "refund_amount", refund_tourist_tax: true })).toEqual(refund(0, true));
    for (const a of [{ room_price: "abc" }, { room_price: "-5" }, {}, { refund_tourist_tax: false }]) {
      expect(read({ situation: "refund_amount", ...a })).toEqual({ ok: false, error: "bad_amount" });
    }
  });

  test("the others need nothing more", () => {
    expect(read({ situation: "no_show" })).toEqual({ ok: true, situation: { kind: "no_show" } });
    expect(read({ situation: "guest_cancels" })).toEqual({ ok: true, situation: { kind: "guest_cancellation", at: NOW } });
    expect(read({ situation: "hotel_cancels" })).toEqual({ ok: true, situation: { kind: "host_cancellation" } });
    expect(read({ situation: "none" })).toEqual({ ok: true, situation: null });
  });

  test("only some of the rooms or guests: no calculation, except for the plain facts", () => {
    for (const situation of ["left_early", "no_show", "guest_cancels", "hotel_cancels", "refund_amount"] as const) {
      expect(read({ situation, left_on: "2026-12-16", whole_booking: false })).toEqual({ ok: false, error: "part_of_booking" });
    }
    expect(read({ situation: "none", whole_booking: false })).toEqual({ ok: true, situation: null });
  });
});
