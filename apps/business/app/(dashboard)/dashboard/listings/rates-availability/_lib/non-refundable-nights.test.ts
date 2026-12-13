import { describe, expect, test } from "bun:test";
import type { RateMeals } from "@openbookings/pricing";
import {
  comparedNightPrice,
  nonRefundableNightText,
  nonRefundableNights,
  summariseNonRefundableNights,
  type PlanNights,
} from "./non-refundable-nights";
import type { RateCell } from "./types";

const NO_MEALS: RateMeals = { breakfast: false, lunch: false, dinner: false };
const BREAKFAST: RateMeals = { breakfast: true, lunch: false, dinner: false };

const plan = (
  id: string,
  isRefundable: boolean,
  nights: (number | null)[],
  { isActive = true, meals = NO_MEALS }: { isActive?: boolean; meals?: RateMeals } = {},
): PlanNights => ({ id, name: id, isActive, isRefundable, meals, nights });

const marked = (marks: Map<string, unknown[]> | undefined, id: string) =>
  marks?.get(id)?.map((m) => (m ? 1 : 0));

describe("nonRefundableNights", () => {
  test("marks the nights a non-refundable rate costs as much as or more than its comparable rate", () => {
    const marks = nonRefundableNights([
      plan("Flexible", true, [19610, 19610, 19610, 19610]),
      plan("Saver", false, [12720, 20000, 19610, 12720]),
    ]);
    expect(marked(marks, "Saver")).toEqual([0, 1, 1, 0]);
    expect(marks.get("Saver")![1]).toMatchObject({ comparableName: "Flexible", comparableCents: 19610, moreCents: 390 });
    expect(marks.get("Saver")![2]).toMatchObject({ moreCents: 0 });
    // Refundable rates are never marked.
    expect(marks.has("Flexible")).toBe(false);
  });

  test("compares each night with the cheapest refundable rate open that night", () => {
    const marks = nonRefundableNights([
      plan("Cheap", true, [10000, null]),
      plan("Dear", true, [15000, 15000]),
      plan("Saver", false, [12000, 12000]),
    ]);
    // Night 1: Cheap at €100 is open, so €120 is more. Night 2: Cheap is closed, Dear at €150 counts.
    expect(marked(marks, "Saver")).toEqual([1, 0]);
  });

  test("only refundable rates with every meal it includes count", () => {
    const marks = nonRefundableNights([
      plan("Room only", true, [10000]),
      plan("With breakfast", true, [13000], { meals: BREAKFAST }),
      plan("Saver breakfast", false, [12000], { meals: BREAKFAST }),
    ]);
    expect(marked(marks, "Saver breakfast")).toEqual([0]);
  });

  test("a closed non-refundable night, or a switched-off plan, is never marked", () => {
    const marks = nonRefundableNights([
      plan("Flexible", true, [10000, 10000]),
      plan("Saver", false, [null, 11000]),
      plan("Off", false, [11000, 11000], { isActive: false }),
    ]);
    expect(marked(marks, "Saver")).toEqual([0, 1]);
    expect(marked(marks, "Off")).toEqual([0, 0]);
  });
});

describe("comparedNightPrice", () => {
  const cell = (over: Partial<RateCell>): RateCell => ({ indicativePriceCents: 10000, reasons: [], ...over }) as RateCell;
  const reason = (code: "STOP_SELL" | "ROOM_CLOSED" | "SOLD_OUT" | "MIN_STAY") =>
    ({ code, source: { kind: "system" }, inherited: false, range: null, ruleId: null }) as RateCell["reasons"][number];

  test("a closed plan or room has no price to compare; sold out and stay rules still do", () => {
    expect(comparedNightPrice(cell({}))).toBe(10000);
    expect(comparedNightPrice(cell({ reasons: [reason("STOP_SELL")] }))).toBeNull();
    expect(comparedNightPrice(cell({ reasons: [reason("ROOM_CLOSED")] }))).toBeNull();
    expect(comparedNightPrice(cell({ reasons: [reason("SOLD_OUT")] }))).toBe(10000);
    expect(comparedNightPrice(cell({ reasons: [reason("MIN_STAY")] }))).toBe(10000);
  });

  test("an unpriced plan has nothing to compare", () => {
    expect(comparedNightPrice(cell({ indicativePriceCents: 0 }))).toBeNull();
  });
});

describe("summariseNonRefundableNights", () => {
  const dates = ["2031-12-23", "2031-12-24", "2031-12-25", "2031-12-26", "2031-12-27"];

  test("counts the nights per non-refundable rate, from the first one", () => {
    const plans = [
      plan("Flexible", true, [19610, 19610, 19610, 19610, 19610]),
      plan("Saver", false, [12720, 20000, 20000, 20000, 12720]),
    ];
    expect(summariseNonRefundableNights({ id: "room-1", name: "Superior" }, plans, dates)).toEqual([
      {
        roomId: "room-1",
        roomName: "Superior",
        rateId: "Saver",
        rateName: "Saver",
        comparableName: "Flexible",
        nights: 3,
        allMore: true,
        firstDate: "2031-12-24",
      },
    ]);
  });

  test("says when some of those nights only cost the same", () => {
    const plans = [plan("Flexible", true, [10000, 10000]), plan("Saver", false, [10000, 11000])];
    expect(summariseNonRefundableNights({ id: "r", name: "R" }, plans, dates.slice(0, 2))[0]).toMatchObject({
      nights: 2,
      allMore: false,
    });
  });

  test("nothing to report when every night is below", () => {
    const plans = [plan("Flexible", true, [10000]), plan("Saver", false, [9000])];
    expect(summariseNonRefundableNights({ id: "r", name: "R" }, plans, dates.slice(0, 1))).toEqual([]);
  });
});

describe("nonRefundableNightText", () => {
  test("names the rate and its price, more or the same", () => {
    const [more] = nonRefundableNights([plan("Flexible", true, [19610]), plan("Saver", false, [20000])]).get("Saver")!;
    expect(nonRefundableNightText(more!)).toBe("Costs more than Flexible (€196.10) this night");
    const [same] = nonRefundableNights([plan("Flexible", true, [19610]), plan("Saver", false, [19610])]).get("Saver")!;
    expect(nonRefundableNightText(same!)).toBe("Costs the same as Flexible (€196.10) this night");
  });
});
