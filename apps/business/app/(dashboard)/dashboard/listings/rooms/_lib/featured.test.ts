import { describe, expect, test } from "bun:test";
import { featuredTwinIds, featuredToastText, featureSwitchText, featuredWhenText } from "./featured";
import type { RatePlanRecord } from "./types";

const rate = (id: string, over: Partial<RatePlanRecord> = {}): RatePlanRecord => ({
  id,
  roomId: "room-1",
  name: "Christmas Special (All-in)",
  description: null,
  breakfast: true,
  lunch: true,
  dinner: true,
  extras: ["spa_access"],
  otherInclusion: "Christmas Eve dinner with champagne",
  minAdvanceDays: 0,
  maxAdvanceDays: null,
  refundable: true,
  active: true,
  priced: true,
  barCents: 31270,
  sortOrder: 0,
  openRuns: [],
  ...over,
});

const christmas = rate("christmas");
const christmasNr = rate("christmas-nr", { refundable: false });
const flex = rate("flex", { name: "Flexible", breakfast: false, lunch: false, dinner: false, extras: [], otherInclusion: null });

describe("featuredTwinIds", () => {
  test("the same offer on the other terms shares the card; other rates don't", () => {
    expect([...featuredTwinIds([christmas, christmasNr, flex], "christmas")]).toEqual(["christmas-nr"]);
    expect([...featuredTwinIds([christmas, christmasNr, flex], "christmas-nr")]).toEqual(["christmas"]);
    expect([...featuredTwinIds([christmas, rate("lighter", { refundable: false, extras: [] })], "christmas")]).toEqual([]);
  });

  test("nothing featured, or a rate no longer listed: no twins", () => {
    expect(featuredTwinIds([christmas, christmasNr], null).size).toBe(0);
    expect(featuredTwinIds([christmas, christmasNr], "archived").size).toBe(0);
  });
});

describe("featureSwitchText", () => {
  test("names the other version of whichever is open", () => {
    expect(featureSwitchText(true)).toContain("Its non-refundable version joins it.");
    expect(featureSwitchText(false)).toContain("Its free-cancellation version joins it.");
  });
});

describe("featuredWhenText", () => {
  const today = "2026-12-13";
  const open = { first: "2026-12-23", last: "2026-12-27", stretches: 1, everyNight: false };

  test("the first and last open night", () => {
    expect(featuredWhenText(open, { active: true, today })).toBe(
      "Guests see it from 23 Dec to 27 Dec, the nights this rate is open. On other dates the room's other rates come first.",
    );
  });

  test("several runs, into next year", () => {
    expect(featuredWhenText({ ...open, last: "2027-03-31", stretches: 3 }, { active: true, today })).toBe(
      "Guests see it on 3 stretches between 23 Dec 2026 and 31 Mar 2027, the nights this rate is open. On other dates the room's other rates come first.",
    );
  });

  test("switched off, closed all year, open all year", () => {
    expect(featuredWhenText(open, { active: false, today })).toBe("Shows once this rate is switched on.");
    expect(featuredWhenText(null, { active: true, today })).toMatch(/can't be booked on any night/);
    expect(featuredWhenText({ ...open, everyNight: true }, { active: true, today })).toMatch(/every night of the coming year/);
  });
});

describe("featuredToastText", () => {
  test("says instead of whom, and nothing odd when the star moves to the other version", () => {
    expect(featuredToastText(christmas, flex, new Set())).toBe("Christmas Special (All-in) is now featured, instead of Flexible.");
    expect(featuredToastText(christmas, null, new Set())).toBe("Christmas Special (All-in) is now featured.");
    expect(featuredToastText(christmasNr, christmas, new Set(["christmas-nr"]))).toBe(
      "Christmas Special (All-in) is still featured: both versions share the card.",
    );
  });
});
