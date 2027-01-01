import { describe, expect, it } from "bun:test";
import { policyView } from "./policy-view";

const snapshotted = {
  cancellation_tier: "flex" as const,
  check_in_at: "2026-11-10T14:00:00+00:00",
  full_refund_until: "2026-11-09T14:00:00+00:00",
  cancelled_at: null,
};
const NOW = new Date("2026-10-20T10:00:00Z");

/** The view of a booking whose rules are known. */
function knownView(...a: Parameters<typeof policyView>) {
  const view = policyView(...a);
  if (view.unknown_rules !== undefined) throw new Error("rules not known");
  return view;
}

describe("policyView", () => {
  it("names the Annex B tier and states the booked deadlines as local dates", () => {
    expect(policyView(snapshotted, "Europe/Amsterdam", "2026-10-01T10:00:00+00:00", NOW)).toEqual({
      tier: "Flex",
      terms: "Free cancellation until 24 hours before check-in. After that, the room price isn't refunded.",
      deadlines: [
        "Free cancellation until Mon 9 Nov 2026, 15:00.",
        "After that, the room price isn't refunded.",
        "If you leave early, the hotel decides whether to refund the nights you don't stay.",
        "Tourist tax is refunded for every night you don't stay, also if you don't show up.",
        "If you don't show up, the room price isn't refunded. The tourist tax is.",
      ],
      no_show: "If you don't show up, the room price isn't refunded. The tourist tax is.",
      leaving_early: "If you leave early, the hotel decides whether to refund the nights you don't stay.",
      tourist_tax: "Tourist tax is refunded for every night you don't stay, also if you don't show up.",
      cancelled_at: null,
    });
  });

  it("follows the rules the room was booked under, and its town", () => {
    const old = knownView({ ...snapshotted, policy_version: "annex-b-2026-10-30-rev3" }, "Europe/Amsterdam", null, NOW);
    expect(old.no_show).toBe("If you don't show up, nothing is refunded, tourist tax included.");
    expect(old.leaving_early).toBe("If you leave early, the next 7 nights are charged and any nights after that are refunded.");
    expect(old.older_rules).toContain("leaves 7 or fewer nights early gets none of the room price back");
    const kept = knownView({ ...snapshotted, keeps_unstayed_tax: true }, "Europe/Amsterdam", null, NOW);
    expect(kept).not.toHaveProperty("older_rules");
    expect(kept.no_show).toBe("If you don't show up, the room price isn't refunded, and neither is tourist tax the town charges on nights not stayed.");
    expect(kept.tourist_tax).toContain("also charges tourist tax on nights that are paid for but not stayed");
  });

  it("gives no rule for a booking whose rules this release doesn't know", () => {
    const view = policyView({ ...snapshotted, policy_version: "annex-b-2099-rev9" }, "Europe/Amsterdam", null, NOW);
    expect(view.unknown_rules).toContain("escalate_to_human");
    expect(Object.keys(view).sort()).toEqual(["cancelled_at", "tier", "unknown_rules"]);
  });

  it("a non-refundable room is Non-refundable", () => {
    const view = policyView({ ...snapshotted, cancellation_tier: "non_refundable", full_refund_until: null }, "Europe/Amsterdam", null, NOW);
    expect(view.tier).toBe("Non-refundable");
  });

  it("a booking not yet confirmed has no deadlines to quote", () => {
    const view = knownView({ ...snapshotted, check_in_at: null, full_refund_until: null }, "Europe/Amsterdam", null, NOW);
    expect(view.deadlines).toBeNull();
  });
});
