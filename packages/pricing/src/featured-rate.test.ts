import { describe, expect, test } from "bun:test";
import { openNightsWithin, sharesFeaturedCard, type FeaturableRate } from "./featured-rate";

const FULL = { breakfast: true, lunch: true, dinner: true };
const christmas: FeaturableRate = {
  name: "Christmas Special (All-in)",
  meals: FULL,
  extras: ["spa_access", "late_check_out"],
  otherInclusion: "Christmas Eve dinner with champagne",
};

describe("sharesFeaturedCard", () => {
  test("the same offer on other terms joins, whatever the case, spacing or order of extras", () => {
    expect(
      sharesFeaturedCard(christmas, {
        ...christmas,
        name: " christmas special  (all-in) ",
        extras: ["late_check_out", "spa_access"],
        otherInclusion: "Christmas Eve dinner with champagne ",
      }),
    ).toBe(true);
  });

  test("other meals, extras, own words or another name don't", () => {
    expect(sharesFeaturedCard(christmas, { ...christmas, meals: { ...FULL, lunch: false } })).toBe(false);
    expect(sharesFeaturedCard(christmas, { ...christmas, extras: ["spa_access"] })).toBe(false);
    expect(sharesFeaturedCard(christmas, { ...christmas, otherInclusion: null })).toBe(false);
    expect(sharesFeaturedCard(christmas, { ...christmas, name: "New Year Special" })).toBe(false);
  });
});

describe("openNightsWithin", () => {
  const today = "2026-12-13";

  test("one run of nights: its first and last night", () => {
    expect(openNightsWithin([["2026-12-23", "2026-12-27"]], { today })).toEqual({
      first: "2026-12-23",
      last: "2026-12-27",
      stretches: 1,
      everyNight: false,
    });
  });

  test("separate runs are counted; runs that touch are one", () => {
    const runs = [
      ["2027-02-01", "2027-02-03"],
      ["2026-12-23", "2026-12-24"],
      ["2026-12-25", "2026-12-27"],
    ] as const;
    expect(openNightsWithin(runs, { today })).toMatchObject({ first: "2026-12-23", last: "2027-02-03", stretches: 2 });
  });

  test("cut to the coming year, from today: a cached run that started yesterday starts today", () => {
    expect(openNightsWithin([["2026-12-12", "2028-01-01"]], { today })).toEqual({
      first: "2026-12-13",
      last: "2027-12-12",
      stretches: 1,
      everyNight: true,
    });
  });

  test("the rate's booking window narrows it", () => {
    const runs = [["2026-12-12", "2028-01-01"]] as const;
    expect(openNightsWithin(runs, { today, minAdvanceDays: 7, maxAdvanceDays: 30 })).toMatchObject({
      first: "2026-12-20",
      last: "2027-01-12",
      everyNight: false,
    });
  });

  test("no night left: null", () => {
    expect(openNightsWithin([], { today })).toBeNull();
    expect(openNightsWithin([["2026-12-01", "2026-12-12"]], { today })).toBeNull();
    expect(openNightsWithin([["2026-12-14", "2026-12-16"]], { today, minAdvanceDays: 7 })).toBeNull();
  });
});
