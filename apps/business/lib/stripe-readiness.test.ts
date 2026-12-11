import { describe, expect, test } from "bun:test";
import { isStripeAccountReady, stripePhase } from "./stripe-readiness";

const ready = {
  accountId: "acct_1",
  currentlyDue: [],
  eventuallyDue: ["company.tax_id"],
  chargesEnabled: true,
  payoutsEnabled: true,
  detailsSubmitted: true,
};

describe("isStripeAccountReady", () => {
  test("an account with nothing due that can take payments and be paid out is ready", () => {
    expect(isStripeAccountReady(ready)).toBe(true);
  });

  test("an account with requirements currently due is not", () => {
    expect(isStripeAccountReady({ ...ready, currentlyDue: ["external_account"] })).toBe(false);
  });

  test("an account that cannot take payments is not", () => {
    expect(isStripeAccountReady({ ...ready, chargesEnabled: false })).toBe(false);
  });

  test("an account that can take payments but cannot be paid out is not", () => {
    expect(isStripeAccountReady({ ...ready, payoutsEnabled: false })).toBe(false);
  });
});

describe("stripePhase", () => {
  test("connected: payments and payouts on, nothing due", () => {
    expect(stripePhase(ready)).toBe("connected");
  });

  test("needs details: the host hasn't finished Stripe's form, or Stripe asks for more", () => {
    expect(stripePhase({ ...ready, detailsSubmitted: false, chargesEnabled: false, payoutsEnabled: false })).toBe(
      "needs-details",
    );
    expect(stripePhase({ ...ready, currentlyDue: ["external_account"] })).toBe("needs-details");
  });

  test("under review: details in, nothing due, Stripe not done enabling", () => {
    expect(stripePhase({ ...ready, chargesEnabled: false })).toBe("under-review");
    expect(stripePhase({ ...ready, payoutsEnabled: false })).toBe("under-review");
  });
});
