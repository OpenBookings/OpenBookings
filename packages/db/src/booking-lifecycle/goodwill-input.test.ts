import { describe, expect, test } from "bun:test";
import { issueGoodwillRefund, type LifecycleDeps } from "./index";

// A database that fails the test if it is touched: the amount check has to
// happen before the booking is loaded, let alone before anything is inserted.
const untouchable: NonNullable<LifecycleDeps["db"]> = {
  query: () => {
    throw new Error("database touched");
  },
  transaction: () => {
    throw new Error("database touched");
  },
};
const deps: LifecycleDeps = { refund: async () => ({ id: "re_1" }) as never, db: untouchable };
const host = { kind: "host" as const, userId: "host-1" };
const issue = (roomPriceCents: number, touristTax: boolean) =>
  issueGoodwillRefund(deps, { bookingId: "b", actor: host, roomPriceCents, touristTax });

describe("issueGoodwillRefund input", () => {
  test("rejects NaN, Infinity and fractions of a cent before touching the database", async () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 12.5]) {
      await expect(issue(bad, true)).rejects.toThrow(RangeError);
    }
  });

  test("rejects a non-number, or a tourist tax that isn't yes or no, that got past the type system", async () => {
    await expect(issue("1000" as unknown as number, false)).rejects.toThrow(RangeError);
    for (const bad of [undefined, "false", 1]) await expect(issue(1_000, bad as unknown as boolean)).rejects.toThrow(RangeError);
  });

  test("a guest is still refused first, without an error", async () => {
    expect(
      await issueGoodwillRefund(deps, { bookingId: "b", actor: { kind: "guest", userId: "g" }, roomPriceCents: Number.NaN, touristTax: false }),
    ).toEqual({ ok: false, error: "not_allowed" });
  });
});
