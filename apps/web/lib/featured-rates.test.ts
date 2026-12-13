import { describe, expect, test } from "bun:test";
import type { DbRoom } from "@/app/p/[hotel_slug]/_components/constants";
import { withFeaturedRates } from "./featured-rates";

const room = (over: Partial<DbRoom> = {}): DbRoom => ({
  id: "room",
  name: "Superior",
  description: null,
  room_type: null,
  bed_type: null,
  size_sqm: null,
  max_occupancy: 2,
  images: [],
  tags: [],
  rate_plans: [
    {
      id: "christmas",
      name: "Christmas Special",
      bar_cents: 31270,
      currency: "EUR",
      is_refundable: true,
      meal_plan: "Full board",
      meals: { breakfast: true, lunch: true, dinner: true },
      extras: [],
      other_inclusion: null,
    },
  ],
  ...over,
});

const featured = (over: Partial<NonNullable<DbRoom["featured_rate"]>> = {}) => ({
  id: "christmas",
  min_advance_booking: null,
  max_advance_booking: null,
  open_runs: [["2026-12-23", "2026-12-27"]] as [string, string][],
  ...over,
});

describe("withFeaturedRates", () => {
  test("the featured rate and the nights it can be booked from today", () => {
    const [r] = withFeaturedRates([room({ featured_rate: featured() })], "2026-12-13");
    expect(r.featured).toEqual({
      rateId: "christmas",
      open: { first: "2026-12-23", last: "2026-12-27", stretches: 1, everyNight: false },
    });
  });

  test("its booking window counts: book at least 15 days ahead leaves no Christmas night on 13 Dec", () => {
    const [r] = withFeaturedRates([room({ featured_rate: featured({ min_advance_booking: 15 }) })], "2026-12-13");
    expect(r.featured).toEqual({ rateId: "christmas", open: null });
  });

  test("no featured rate, or one the page doesn't list, features nothing", () => {
    expect(withFeaturedRates([room()], "2026-12-13")[0].featured).toBeNull();
    expect(withFeaturedRates([room({ featured_rate: featured({ id: "gone" }) })], "2026-12-13")[0].featured).toBeNull();
  });
});
