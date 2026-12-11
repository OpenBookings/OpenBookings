import { describe, expect, test } from "bun:test";
import {
  STRIPE_STANDARD_EEA_FIXED_CENTS,
  STRIPE_STANDARD_EEA_LABEL,
  STRIPE_STANDARD_EEA_PERCENT_BPS,
  stripeStandardFeeCents,
} from "./stripe-pricing";

describe("Stripe's standard EEA card fee", () => {
  test("is 1.5% + €0.25", () => {
    expect(STRIPE_STANDARD_EEA_PERCENT_BPS).toBe(150);
    expect(STRIPE_STANDARD_EEA_FIXED_CENTS).toBe(25);
    expect(STRIPE_STANDARD_EEA_LABEL).toBe("1.5% + €0.25");
  });

  test("on €360 it is €5.65", () => {
    expect(stripeStandardFeeCents(36000)).toBe(565);
  });

  test("rounds to whole cents, half up", () => {
    // 1.5% of €1.00 = 1.5 cents → 2, plus 25.
    expect(stripeStandardFeeCents(100)).toBe(27);
    // 1.5% of €0.33 = 0.495 cents → 0, plus 25.
    expect(stripeStandardFeeCents(33)).toBe(25);
    expect(stripeStandardFeeCents(0)).toBe(25);
  });

  test("refuses amounts that aren't whole, non-negative cents", () => {
    expect(() => stripeStandardFeeCents(-1)).toThrow();
    expect(() => stripeStandardFeeCents(1.5)).toThrow();
  });
});
