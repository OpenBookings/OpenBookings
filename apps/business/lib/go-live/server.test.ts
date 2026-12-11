import { describe, expect, test } from "bun:test";
import { loadStripeState } from "./server";

const account = (extra: Record<string, unknown>) => async (id: string) => ({ id, ...extra });

describe("loadStripeState", () => {
  test("no account on the hotel", async () => {
    expect(await loadStripeState(null, account({}), 100)).toBe("no-account");
  });

  test("Part D's three phases", async () => {
    expect(await loadStripeState("acct_1", account({ details_submitted: false }), 100)).toBe("needs-details");
    expect(
      await loadStripeState("acct_1", account({ details_submitted: true, requirements: { currently_due: ["x"] } }), 100),
    ).toBe("needs-details");
    expect(await loadStripeState("acct_1", account({ details_submitted: true }), 100)).toBe("under-review");
    expect(
      await loadStripeState(
        "acct_1",
        account({ details_submitted: true, charges_enabled: true, payouts_enabled: true }),
        100,
      ),
    ).toBe("connected");
  });

  test("a failing or slow Stripe is unknown, not \"not connected\"", async () => {
    expect(await loadStripeState("acct_1", async () => Promise.reject(new Error("down")), 100)).toBe("unknown");
    const never = () => new Promise<never>(() => {});
    expect(await loadStripeState("acct_1", never, 5)).toBe("unknown");
  });
});
