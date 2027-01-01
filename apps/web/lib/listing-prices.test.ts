import { describe, expect, test } from "bun:test";
import { POLICY_VERSION, type TouristTaxRule } from "@openbookings/pricing";
import type { DbRoom } from "@/app/p/[hotel_slug]/_components/constants";
import { withAllInPrices, withCancellationTerms } from "./listing-prices";

const NO_EXTRAS = { meals: { breakfast: false, lunch: false, dinner: false }, extras: [], other_inclusion: null };

const room = (extra: Partial<DbRoom> = {}): DbRoom => ({
  id: "r1",
  name: "Garden",
  description: null,
  room_type: null,
  bed_type: null,
  size_sqm: null,
  max_occupancy: 3,
  base_occupancy: 2,
  images: [],
  tags: [],
  rate_plans: [
    { id: "p1", name: "Room only", bar_cents: 10000, currency: "EUR", is_refundable: true, meal_plan: null, ...NO_EXTRAS },
  ],
  ...extra,
});

const perPersonPerNight: TouristTaxRule = {
  effectiveFrom: "2026-01-01",
  charges: [{ kind: "fixed", amountCents: 250, perPerson: true, perNight: true, perRoom: false }],
  childrenExempt: false,
  maxNights: null,
};

describe("withAllInPrices", () => {
  test("a night's price includes tourist tax for the room's standard number of guests", () => {
    const [r] = withAllInPrices([room()], [perPersonPerNight], "2026-10-30");
    expect(r.rate_plans[0].price_per_night_cents).toBe(10500);
  });

  test("without rules it is the host's rate", () => {
    const [r] = withAllInPrices([room()], [], "2026-10-30");
    expect(r.rate_plans[0].price_per_night_cents).toBe(10000);
  });

  test("a rule that has not started yet is not applied", () => {
    const [r] = withAllInPrices([room()], [{ ...perPersonPerNight, effectiveFrom: "2027-01-01" }], "2026-10-30");
    expect(r.rate_plans[0].price_per_night_cents).toBe(10000);
  });

  test("tonight's price, where tonight can be booked, replaces the base rate", () => {
    const [r] = withAllInPrices([room()], [perPersonPerNight], "2026-10-30", { p1: { priceCents: 14750, sellable: true } });
    expect(r.rate_plans[0].price_per_night_cents).toBe(14750);
    expect(r.rate_plans[0].price_from).toBeUndefined();
  });

  test("a rate that can't be booked tonight shows its base rate, as \"from\"", () => {
    const [r] = withAllInPrices([room()], [perPersonPerNight], "2026-10-30", { p1: { priceCents: 14750, sellable: false } });
    expect(r.rate_plans[0]).toMatchObject({ price_per_night_cents: 10500, price_from: true });
    const [unpriced] = withAllInPrices([room()], [perPersonPerNight], "2026-10-30");
    expect(unpriced.rate_plans[0]).toMatchObject({ price_per_night_cents: 10500, price_from: true });
  });

  test("a room without a standard occupancy is priced for one guest", () => {
    const [r] = withAllInPrices([room({ base_occupancy: undefined })], [perPersonPerNight], "2026-10-30");
    expect(r.rate_plans[0].price_per_night_cents).toBe(10250);
  });
});

describe("withCancellationTerms", () => {
  const plan = (id: string, barCents: number, is_refundable: boolean) => ({
    id,
    name: id,
    bar_cents: barCents,
    currency: "EUR",
    is_refundable,
    meal_plan: null,
    ...NO_EXTRAS,
    price_per_night_cents: barCents,
  });

  test("a refundable rate carries the property's tier", () => {
    const [r] = withCancellationTerms([room({ rate_plans: [plan("flex", 10000, true)] })], "flex", POLICY_VERSION);
    expect(r.rate_plans[0].cancellation_tier).toBe("flex");
    expect(r.rate_plans[0].cancellation_summary).toBe("Free cancellation until 24 hours before check-in. After that, the room price isn't refunded.");
  });

  test("every Non-refundable rate is shown, whatever its price, with the Non-refundable tier", () => {
    for (const nrCents of [9000, 9500, 10000, 12000]) {
      const [r] = withCancellationTerms(
        [room({ rate_plans: [plan("refundable", 10000, true), plan("saver", nrCents, false)] })],
        "standard",
        POLICY_VERSION,
      );
      expect(r.rate_plans.map((p) => [p.id, p.cancellation_tier])).toEqual([
        ["refundable", "standard"],
        ["saver", "non_refundable"],
      ]);
    }
  });

  test("a Non-refundable rate with no refundable rate beside it is shown on its own", () => {
    const [r] = withCancellationTerms([room({ rate_plans: [plan("saver", 9000, false)] })], "flex", POLICY_VERSION);
    expect(r.rate_plans.map((p) => [p.id, p.cancellation_tier])).toEqual([["saver", "non_refundable"]]);
  });
});

describe("a rate a connected app prices", () => {
  const managedRoom = (plans: Partial<DbRoom["rate_plans"][number]>[]): DbRoom =>
    room({
      rate_plans: plans.map((p, i) => ({
        id: `p${i + 1}`,
        name: `Rate ${i + 1}`,
        bar_cents: 10000,
        currency: "EUR",
        is_refundable: true,
        meal_plan: null,
        ...NO_EXTRAS,
        ...p,
      })),
    });

  test("bookable tonight: the app's price", () => {
    const [r] = withAllInPrices([managedRoom([{}])], [perPersonPerNight], "2026-10-30", {
      p1: { priceCents: 18650, sellable: true, managed: true },
    });
    expect(r.rate_plans[0]).toEqual({
      id: "p1",
      name: "Rate 1",
      currency: "EUR",
      is_refundable: true,
      meal_plan: null,
      ...NO_EXTRAS,
      managed: true,
      price_per_night_cents: 18650,
    });
  });

  test("not bookable tonight: the app's price as \"from\", never the base rate", () => {
    const [r] = withAllInPrices([managedRoom([{}])], [perPersonPerNight], "2026-10-30", {
      p1: { priceCents: 18650, sellable: false, managed: true },
    });
    expect(r.rate_plans[0]).toMatchObject({ price_per_night_cents: 18650, price_from: true });
    expect(r.rate_plans[0].bar_cents).toBeUndefined();
  });

  test("no app price tonight: no price", () => {
    const [r] = withAllInPrices([managedRoom([{}])], [perPersonPerNight], "2026-10-30", {
      p1: { priceCents: null, sellable: false, managed: true },
    });
    expect(r.rate_plans[0].price_per_night_cents).toBeNull();
    expect(r.rate_plans[0].price_from).toBeUndefined();
    expect(r.rate_plans[0].bar_cents).toBeUndefined();
  });

  test("tonight's prices failed: the page data's flag still keeps the base rate off", () => {
    const [r] = withAllInPrices([managedRoom([{ managed: true }])], [perPersonPerNight], "2026-10-30", {});
    expect(r.rate_plans[0].price_per_night_cents).toBeNull();
    expect(r.rate_plans[0].bar_cents).toBeUndefined();
  });

  test("tonight's prices are live: a plan no longer managed gets its base rate back", () => {
    const [r] = withAllInPrices([managedRoom([{ managed: true }])], [perPersonPerNight], "2026-10-30", {
      p1: { priceCents: 14750, sellable: false },
    });
    expect(r.rate_plans[0]).toMatchObject({ price_per_night_cents: 10500, price_from: true, bar_cents: 10000 });
  });

  test("every rate keeps its cancellation tier, priced tonight or not", () => {
    const rooms = withAllInPrices([managedRoom([{}, { is_refundable: false }])], [], "2026-10-30", {
      p1: { priceCents: null, sellable: false, managed: true },
      p2: { priceCents: 17000, sellable: true, managed: true },
    });
    const [r] = withCancellationTerms(rooms, "standard", POLICY_VERSION);
    expect(r.rate_plans.map((p) => [p.id, p.cancellation_tier, p.price_per_night_cents])).toEqual([
      ["p1", "standard", null],
      ["p2", "non_refundable", 17000],
    ]);
  });
});
