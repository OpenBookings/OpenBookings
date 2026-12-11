import { describe, expect, test } from "bun:test";
import type { GoLiveBlocker, StripeState } from "./checklist";
import { runGoLive, type GoLiveCoreDeps } from "./go-live";

function deps(state: { isActive: boolean; blockers: GoLiveBlocker[]; stripe?: StripeState } | null) {
  const calls: string[] = [];
  const d: GoLiveCoreDeps = {
    state: async () => (state ? { stripe: "connected", ...state } : null),
    activate: async () => {
      calls.push("activate");
      return true;
    },
    afterActivate: async () => {
      calls.push("after");
    },
  };
  return { d, calls };
}

describe("runGoLive", () => {
  test("blocked: refused with what is still needed, nothing written", async () => {
    const { d, calls } = deps({ isActive: false, blockers: ["photos", "stripe"] });
    expect(await runGoLive(d)).toEqual({
      ok: false,
      error: "Still needed: photos, Stripe.",
      blockers: ["photos", "stripe"],
    });
    expect(calls).toEqual([]);
  });

  test("a Stripe we couldn't reach says so", async () => {
    const { d, calls } = deps({ isActive: false, blockers: ["stripe"], stripe: "unknown" });
    const result = await runGoLive(d);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toBe("We couldn't reach Stripe just now. Try again in a moment.");
    expect(calls).toEqual([]);
  });

  test("allowed: goes live, then refreshes the pages", async () => {
    const { d, calls } = deps({ isActive: false, blockers: [] });
    expect(await runGoLive(d)).toEqual({ ok: true, alreadyLive: false });
    expect(calls).toEqual(["activate", "after"]);
  });

  test("an already-live hotel is left alone, whatever the rules say now", async () => {
    const { d, calls } = deps({ isActive: true, blockers: ["photos"] });
    expect(await runGoLive(d)).toEqual({ ok: true, alreadyLive: true });
    expect(calls).toEqual([]);
  });

  test("a hotel the user can't read is not found", async () => {
    const { d, calls } = deps(null);
    expect(await runGoLive(d)).toEqual({ ok: false, error: "Not found", blockers: [] });
    expect(calls).toEqual([]);
  });

  test("a second click that loses the race reads as already live", async () => {
    const { d, calls } = deps({ isActive: false, blockers: [] });
    d.activate = async () => {
      calls.push("activate");
      return false;
    };
    expect(await runGoLive(d)).toEqual({ ok: true, alreadyLive: true });
    expect(calls).toEqual(["activate"]);
  });
});
