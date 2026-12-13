import { describe, expect, test } from "bun:test";
import { NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT, type RateMeals } from "@openbookings/pricing";
import {
  nonRefundableIssues,
  nonRefundableStanding,
  nonRefundableWarningText,
  nonRefundableWarnings,
  type GuardRate,
} from "./refundable-guard";

const NO_MEALS: RateMeals = { breakfast: false, lunch: false, dinner: false };
const BREAKFAST: RateMeals = { breakfast: true, lunch: false, dinner: false };

const rate = (
  id: string,
  barCents: number,
  isRefundable: boolean,
  { isActive = true, meals = NO_MEALS }: { isActive?: boolean; meals?: RateMeals } = {},
): GuardRate => ({ id, name: id, barCents, isRefundable, isActive, meals });

const ids = (warnings: { rateId: string }[]) => warnings.map((w) => w.rateId);

describe("nonRefundableWarnings", () => {
  test("a non-refundable rate with no refundable rate beside it is fine", () => {
    expect(nonRefundableWarnings([], rate("nr", 9000, false))).toEqual([]);
  });

  test("any amount below the comparable rate is fine: the 10% is only advice", () => {
    expect(nonRefundableWarnings([rate("r", 10000, true)], rate("nr", 9999, false))).toEqual([]);
  });

  test("the same price or more is warned about, with the comparison", () => {
    const recommended = (10000 * (100 - NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT)) / 100;
    expect(nonRefundableWarnings([rate("r", 10000, true)], rate("nr", 10000, false))).toEqual([
      {
        rateId: "nr",
        rateName: "nr",
        priceCents: 10000,
        comparableId: "r",
        comparableName: "r",
        comparableCents: 10000,
        moreCents: 0,
        recommendedMaxCents: recommended,
      },
    ]);
    expect(nonRefundableWarnings([rate("r", 10000, true)], rate("nr", 10500, false))[0]).toMatchObject({
      moreCents: 500,
    });
  });

  test("it is compared with the cheapest refundable rate, not any one of them", () => {
    const rates = [rate("cheap", 9000, true), rate("dear", 20000, true)];
    expect(nonRefundableWarnings(rates, rate("nr", 9500, false))[0]).toMatchObject({
      comparableId: "cheap",
      comparableCents: 9000,
    });
  });

  test("only refundable rates with every meal it includes count", () => {
    // Room-only Flexible doesn't include the breakfast this one does.
    const rates = [rate("room-only", 9000, true), rate("with-breakfast", 12000, true, { meals: BREAKFAST })];
    expect(nonRefundableWarnings(rates, rate("nr", 11000, false, { meals: BREAKFAST }))).toEqual([]);
    expect(nonRefundableWarnings(rates, rate("nr", 12500, false, { meals: BREAKFAST }))[0]).toMatchObject({
      comparableId: "with-breakfast",
    });
    // A room-only Non-refundable rate is compared with breakfast rates too.
    expect(nonRefundableWarnings([rate("with-breakfast", 9000, true, { meals: BREAKFAST })], rate("nr", 9500, false))).toHaveLength(1);
  });

  test("inactive or unpriced refundable rates don't count", () => {
    expect(nonRefundableWarnings([rate("r", 9000, true, { isActive: false })], rate("nr", 9500, false))).toEqual([]);
    expect(nonRefundableWarnings([rate("r", 0, true)], rate("nr", 9500, false))).toEqual([]);
  });

  test("an inactive non-refundable rate is never warned about", () => {
    expect(nonRefundableWarnings([rate("r", 9000, true)], rate("nr", 9500, false, { isActive: false }))).toEqual([]);
  });

  test("switching off or archiving a refundable rate never warns: the comparison can only get easier", () => {
    const rates = [rate("r", 9000, true), rate("r2", 12000, true), rate("nr", 10000, false)];
    expect(nonRefundableWarnings(rates, rate("r", 9000, true, { isActive: false }))).toEqual([]);
  });

  test("a refundable rate that would undercut a selling non-refundable one is warned about", () => {
    const rates = [rate("nr", 9000, false), rate("r-off", 8500, true, { isActive: false })];
    expect(ids(nonRefundableWarnings(rates, rate("r-new", 8500, true)))).toEqual(["nr"]);
    expect(ids(nonRefundableWarnings(rates, rate("r-off", 8500, true)))).toEqual(["nr"]);
  });

  test("adding a meal to a cheap refundable rate can make it the comparable one", () => {
    const rates = [rate("r", 8000, true), rate("nr", 9000, false, { meals: BREAKFAST }), rate("r-b", 12000, true, { meals: BREAKFAST })];
    expect(ids(nonRefundableWarnings(rates, rate("r", 8000, true, { meals: BREAKFAST })))).toEqual(["nr"]);
  });

  test("a non-refundable rate that was already out of line doesn't hold up an unrelated save", () => {
    const rates = [rate("r", 10000, true), rate("nr-old", 10200, false)];
    expect(nonRefundableWarnings(rates, rate("r2", 15000, true))).toEqual([]);
  });

  test("every rate the change puts out of line is listed", () => {
    const rates = [rate("nr", 9000, false), rate("r-off", 8000, true, { isActive: false }), rate("nr2", 8800, false)];
    expect(ids(nonRefundableWarnings(rates, rate("r-off", 8000, true)))).toEqual(["nr", "nr2"]);
  });
});

describe("nonRefundableIssues", () => {
  test("lists every active non-refundable rate at or above its comparable rate", () => {
    const rates = [rate("r", 10000, true), rate("ok", 9000, false), rate("same", 10000, false), rate("more", 11000, false)];
    expect(ids(nonRefundableIssues(rates))).toEqual(["same", "more"]);
  });
});

describe("nonRefundableWarningText", () => {
  test("says which rate, and whether it costs the same or more", () => {
    const [same] = nonRefundableWarnings([rate("Flexible", 10000, true)], rate("Saver", 10000, false));
    expect(nonRefundableWarningText(same)).toBe(
      "Saver would cost €100, the same as Flexible (€100), which has the same meals and free cancellation.",
    );
    const [more] = nonRefundableWarnings([rate("Flexible", 10000, true)], rate("Saver", 10550, false));
    expect(nonRefundableWarningText(more)).toContain("€105.50, more than Flexible (€100)");
  });
});

describe("nonRefundableStanding", () => {
  test("names the comparable rate and says whether the recommendation is met", () => {
    const rates = [rate("Flexible", 10000, true)];
    expect(nonRefundableStanding(rates, rate("Saver", 9500, false))).toMatchObject({
      comparableName: "Flexible",
      check: { kind: "below", lessCents: 500, meetsRecommendation: false },
    });
    expect(nonRefundableStanding(rates, rate("Saver", 9000, false))?.check).toMatchObject({ meetsRecommendation: true });
    expect(nonRefundableStanding([], rate("Saver", 9000, false))).toEqual({ check: { kind: "alone" }, comparableName: null });
  });

  test("is null for a refundable, inactive or unpriced rate", () => {
    expect(nonRefundableStanding([], rate("r", 9000, true))).toBeNull();
    expect(nonRefundableStanding([], rate("nr", 9000, false, { isActive: false }))).toBeNull();
    expect(nonRefundableStanding([], rate("nr", 0, false))).toBeNull();
  });
});
