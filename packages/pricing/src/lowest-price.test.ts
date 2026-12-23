import { describe, expect, test } from "bun:test";
import {
  lowestNightCents,
  resolveNightlyRates,
  resolveRoom,
  type Modifier,
  type ResolvedRoom,
  type RoomRow,
} from "./calculator";

/**
 * The room's lowest price: no mix of rules and discounts sells a night below
 * it. Checkout shows the parts of a price, and drops the breakdown when they
 * don't add up, so every case also checks that they do.
 */

// Fri 3, Sat 4 and Sun 5 July 2026.
const DATES = ["2026-07-03", "2026-07-04", "2026-07-05"];
const TODAY = "2026-06-01";

const weekday = (value: number, type: "percent" | "flat" = "percent"): Modifier => ({
  type: "day_of_week",
  adjustment_type: type,
  adjustment_value: value,
  trigger_condition: { days_of_week: [6] },
  sort_order: 1,
});
const longStay = (value: number): Modifier => ({
  type: "length_of_stay",
  adjustment_type: "percent",
  adjustment_value: value,
  trigger_condition: { min_nights: 1 },
  sort_order: 2,
});

function stay(
  base: number | number[],
  modifiers: Modifier[],
  row: Partial<RoomRow> = {},
  party = { adults: 2, children: 0 },
): ResolvedRoom {
  const prices = Array.isArray(base) ? base : [base];
  // One night is the Saturday; more nights start on the Friday.
  const dates = prices.length === 1 ? ["2026-07-04"] : DATES.slice(0, prices.length);
  const nights = dates.map((date, i) => ({ date, base_price_cents: prices[i]!, has_override: false }));
  return resolveRoom(
    { base_occupancy: 2, nights, modifiers, ...row } as unknown as RoomRow,
    { ...party, arrivalDate: dates[0]! },
    TODAY,
  );
}

function expectAddsUp(r: ResolvedRoom) {
  const rate = r.rate_nights.reduce((sum, n) => sum + n.priceCents, 0);
  const extra = r.extra_guests.reduce((sum, l) => sum + l.amountCents, 0);
  expect(rate + extra - (r.discount?.amountCents ?? 0)).toBe(r.room_price_cents);
  expect(r.priced_nights.reduce((sum, n) => sum + n.priceCents, 0)).toBe(r.room_price_cents);
  expect(r.trace.reduce((sum, s) => sum + s.delta_cents, 0)).toBe(r.room_price_cents);
  expect(r.trace.at(-1)?.result_cents).toBe(r.room_price_cents);
}

describe("the room's lowest price", () => {
  test("a rule that goes below it stops at it", () => {
    const r = stay(10000, [weekday(-60)], { min_price_cents: 8000 });
    expect(r.room_price_cents).toBe(8000);
    expect(r.trace.at(-1)).toMatchObject({ label: "Lowest price", op: "flat", delta_cents: 4000, result_cents: 8000 });
    expectAddsUp(r);
  });

  test("a price above it stays what it is", () => {
    const r = stay(10000, [weekday(-10)], { min_price_cents: 8000 });
    expect(r.room_price_cents).toBe(9000);
    expect(r.trace.map((s) => s.label)).not.toContain("Lowest price");
  });

  test("it counts per night: a cheap night is lifted, its neighbours are not averaged in", () => {
    const r = stay([20000, 10000, 20000], [weekday(-60)], { min_price_cents: 8000 });
    expect(r.rate_nights.map((n) => n.priceCents)).toEqual([20000, 8000, 20000]);
    expectAddsUp(r);
  });

  test("a discount gives way first, and then shows the amount only: its percentage is no longer true", () => {
    const r = stay(10000, [longStay(-50)], { min_price_cents: 8000 });
    expect(r.room_price_cents).toBe(8000);
    expect(r.rate_nights[0]!.priceCents).toBe(10000);
    expect(r.discount).toEqual({ label: "1+ night discount", percent: null, amountCents: 2000 });
    expectAddsUp(r);
  });

  test("a discount the lowest price leaves nothing of is not shown as one", () => {
    const r = stay(10000, [weekday(-50), longStay(-20)], { min_price_cents: 8000 });
    expect(r.room_price_cents).toBe(8000);
    expect(r.rate_nights[0]!.priceCents).toBe(8000);
    expect(r.discount).toBeNull();
    expect(r.applied_modifiers).not.toContain("length_of_stay");
    expectAddsUp(r);
  });

  test("extra guests pay on top of it", () => {
    const r = stay(10000, [weekday(-60)], { min_price_cents: 8000, extra_adult_fee_cents: 2500 }, { adults: 3, children: 0 });
    expect(r.room_price_cents).toBe(10500);
    expectAddsUp(r);
  });

  test("SiteMinder's own price is never lifted", () => {
    expect(stay(5000, [], { min_price_cents: 8000, managed: true }).room_price_cents).toBe(5000);
  });

  test("a night without a price stays without one", () => {
    expect(stay(0, [], { min_price_cents: 8000 }).room_price_cents).toBe(0);
  });

  test("no lowest price set changes nothing", () => {
    expect(stay(10000, [weekday(-60)], { min_price_cents: null }).room_price_cents).toBe(4000);
  });
});

describe("rules and the discount together", () => {
  test("never take more than 90% off a night", () => {
    const r = stay(10000, [weekday(-90), longStay(-90)]);
    expect(r.room_price_cents).toBe(1000);
    expect(r.discount).toBeNull();
    expectAddsUp(r);
  });

  test("lowestNightCents is the higher of the two limits", () => {
    expect(lowestNightCents(10000, null)).toBe(1000);
    expect(lowestNightCents(10000, 8000)).toBe(8000);
    expect(lowestNightCents(10000, 500)).toBe(1000);
    expect(lowestNightCents(0, 8000)).toBe(0);
  });
});

test("the parts add up and no night sells below the limit, whatever the mix", () => {
  let lifted = 0;
  for (const base of [[333], [9999], [10001, 9999], [20000, 101, 7777]])
    for (const day of [null, -90, -33.33, 40, -2500])
      for (const off of [null, -5, -33.33, -90])
        for (const min of [null, 100, 4567, 25000])
          for (const adults of [1, 2, 4]) {
            const rules = [
              ...(day === null ? [] : [weekday(day, day === -2500 ? "flat" : "percent")]),
              ...(off === null ? [] : [longStay(off)]),
            ];
            const r = stay(base, rules, { min_price_cents: min, extra_adult_fee_cents: 1234 }, { adults, children: 0 });
            expectAddsUp(r);
            const extra = Math.max(0, adults - 2) * 1234;
            r.priced_nights.forEach((n, i) =>
              expect(n.priceCents - extra).toBeGreaterThanOrEqual(lowestNightCents(base[i]!, min)),
            );
            if (r.discount) expect(r.discount.amountCents).toBeGreaterThan(0);
            if (r.trace.some((s) => s.label === "Lowest price")) lifted++;
          }
  expect(lifted).toBeGreaterThan(50);
});

test("the grid shows the same price guests are quoted", () => {
  const rules = [weekday(-60), longStay(-20)];
  const [cell] = resolveNightlyRates(
    [{ date: "2026-07-04", base_price_cents: 10000, has_override: false }],
    rules,
    { baseOccupancy: 2, today: TODAY, minPriceCents: 8000 },
  );
  expect(cell!.price_cents).toBe(8000);
  expect(stay(10000, rules, { min_price_cents: 8000 }).room_price_cents).toBe(cell!.price_cents);
});
