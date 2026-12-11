import { describe, expect, test } from "bun:test";
import { EXAMPLE_NIGHTLY_CENTS, EXAMPLE_NIGHTS, examplePayout } from "./payout-example";

describe("the example payout", () => {
  test("is 3 nights at €120", () => {
    expect(EXAMPLE_NIGHTS).toBe(3);
    expect(EXAMPLE_NIGHTLY_CENTS).toBe(12000);
  });

  test("splits €360 into commission, Stripe's fee and what the host receives", () => {
    expect(examplePayout()).toEqual({
      guestPaysCents: 36000,
      commissionCents: 1620,
      stripeFeeCents: 565,
      youReceiveCents: 33815,
    });
  });

  test("adds up", () => {
    const p = examplePayout();
    expect(p.commissionCents + p.stripeFeeCents + p.youReceiveCents).toBe(p.guestPaysCents);
  });
});
