import { describe, expect, test } from "bun:test";
import { buildPolicySnapshot, type CancellationTier } from "./cancellation";
import {
  describePolicy,
  describePolicySteps,
  EARLY_DEPARTURE_HOST_LINE,
  formatDeadline,
  keepsUnstayedTax,
  NO_SHOW_HOST_LINE,
  NO_SHOW_LINE as NO_SHOW_GUEST_LINE,
  policyRuleLines,
  TIER_LABELS,
  tierSummary,
  unstayedTaxException,
  type PolicyStep,
  UNKNOWN_RULES_LINE,
} from "./cancellation-copy";
import { POLICY_VERSION } from "./policy-rules";

const TZ = "Europe/Amsterdam";
const snapshot = (tier: CancellationTier) =>
  buildPolicySnapshot({
    tier,
    timeZone: TZ,
    checkInTime: "15:00",
    arrivalDate: "2026-11-10",
    confirmedAt: new Date("2026-10-01T10:00:00Z"),
  });
/** Well before any deadline. */
const EARLY = new Date("2026-10-05T10:00:00Z");

const EARLY_LINE = "If you leave early, the hotel decides whether to refund the nights you don't stay.";
const TAX_LINE = "Tourist tax is refunded for every night you don't stay, also if you don't show up.";
const NO_SHOW_LINE = "If you don't show up, the room price isn't refunded. The tourist tax is.";
/** Where the town also taxes nights paid for but not stayed. */
const TAX_KEPT_LINE =
  "The town here also charges tourist tax on nights that are paid for but not stayed. If you leave early or don't show up, that tax is refunded only for nights the hotel refunds.";
const NO_SHOW_KEPT_LINE = "If you don't show up, the room price isn't refunded, and neither is tourist tax the town charges on nights not stayed.";
/** Bookings made under Annex B rev. 3, before 18 Dec 2026. */
const REV3 = {
  early: "If you leave early, the next 7 nights are charged and any nights after that are refunded.",
  tax: "Tourist tax is refunded for nights you don't stay, unless you don't show up.",
  noShow: "If you don't show up, nothing is refunded, tourist tax included.",
};

describe("labels", () => {
  test("the three tier names", () => {
    expect(TIER_LABELS).toEqual({ flex: "Flex", standard: "Standard", non_refundable: "Non-refundable" });
  });

  test("every tier has a one-line summary", () => {
    expect(tierSummary("flex", POLICY_VERSION)).toBe(
      "Free cancellation until 24 hours before check-in. After that, the room price isn't refunded.",
    );
    expect(tierSummary("standard", POLICY_VERSION)).toBe(
      "Free cancellation until 7 days before check-in. After that, the room price isn't refunded.",
    );
    expect(tierSummary("non_refundable", POLICY_VERSION)).toBe(
      "The room price isn't refunded if you cancel.",
    );
  });
});

test("the town tax exception is only said where the rules have it", () => {
  expect(unstayedTaxException(POLICY_VERSION)).toContain("Some towns also charge tourist tax");
  expect(unstayedTaxException("annex-b-2026-10-30-rev3")).toBe("");
});

describe("formatDeadline", () => {
  test("an exact local date and time", () => {
    expect(formatDeadline(new Date("2026-11-03T14:00:00Z"), TZ)).toBe("Tue 3 Nov 2026, 15:00");
  });

  test("uses the property's zone, not the server's", () => {
    expect(formatDeadline(new Date("2026-11-03T14:00:00Z"), "Europe/Lisbon")).toBe("Tue 3 Nov 2026, 14:00");
  });
});

describe("describePolicy", () => {
  test("Flex: the deadline, what happens after, leaving early, tourist tax and no-shows", () => {
    expect(describePolicy(snapshot("flex"), TZ, EARLY)).toEqual([
      "Free cancellation until Mon 9 Nov 2026, 15:00.",
      "After that, the room price isn't refunded.",
      EARLY_LINE,
      TAX_LINE,
      NO_SHOW_LINE,
    ]);
  });

  test("Standard: 7 days before", () => {
    expect(describePolicy(snapshot("standard"), TZ, EARLY)[0]).toBe("Free cancellation until Tue 3 Nov 2026, 15:00.");
  });

  test("Non-refundable", () => {
    expect(describePolicy(snapshot("non_refundable"), TZ, EARLY)).toEqual([
      "This rate is non-refundable.",
      EARLY_LINE,
      TAX_LINE,
      NO_SHOW_LINE,
    ]);
  });

  test("where the town taxes nights not stayed, the tourist tax and no-show lines say so", () => {
    expect(describePolicy(snapshot("flex"), TZ, EARLY, { taxesUnstayedNights: true }).slice(2)).toEqual([
      EARLY_LINE,
      TAX_KEPT_LINE,
      NO_SHOW_KEPT_LINE,
    ]);
  });

  test("a booking made under rev. 3 keeps the words of its rules", () => {
    const old = { ...snapshot("flex"), policyVersion: "annex-b-2026-10-30-rev3" };
    expect(describePolicy(old, TZ, EARLY).slice(2)).toEqual([REV3.early, REV3.tax, REV3.noShow]);
    expect(describePolicy(old, TZ, EARLY, { taxesUnstayedNights: true }).slice(2)).toEqual([REV3.early, REV3.tax, REV3.noShow]);
  });

  test("once the deadline has passed, it says what a cancellation costs now", () => {
    const late = new Date("2026-11-09T20:00:00Z");
    expect(describePolicy(snapshot("flex"), TZ, late)[0]).toBe("If you cancel now, the room price isn't refunded.");
  });
});

describe("describePolicySteps", () => {
  const steps = (tier: CancellationTier, now: Date) => describePolicySteps(snapshot(tier), TZ, now);

  const earlyStep: PolicyStep = {
    kind: "early_departure",
    title: "If you leave early",
    detail: "The hotel decides whether to refund the nights you don't stay. Tourist tax for them is refunded.",
  };
  const noShowStep: PolicyStep = {
    kind: "no_show",
    title: "If you don't show up",
    detail: "The hotel keeps the room price. Tourist tax is refunded.",
  };

  test("flex before the deadline: free, after that, leaving early, no-show", () => {
    expect(steps("flex", EARLY)).toEqual([
      {
        kind: "free",
        title: "Free until Mon 9 Nov, 15:00",
        detail: "Cancel before then and you get everything you paid back.",
        until: "2026-11-09T14:00:00.000Z",
        deadlineLabel: "Mon 9 Nov, 15:00",
      },
      {
        kind: "after",
        title: "After that",
        detail: "The room isn't refunded. Tourist tax for nights you don't stay is.",
      },
      earlyStep,
      noShowStep,
    ]);
  });

  test("flex after the deadline drops the free step", () => {
    const kinds = steps("flex", new Date("2026-11-09T20:00:00Z")).map((s) => s.kind);
    expect(kinds).toEqual(["after", "early_departure", "no_show"]);
  });

  test("where the town taxes nights not stayed, leaving early and no-shows keep it", () => {
    const kept = describePolicySteps(snapshot("standard"), TZ, EARLY, { taxesUnstayedNights: true });
    expect(kept.slice(-2)).toEqual([
      {
        kind: "early_departure",
        title: "If you leave early",
        detail: "The hotel decides whether to refund the nights you don't stay. Tourist tax the town charges on nights not stayed is refunded only for nights it refunds.",
      },
      { kind: "no_show", title: "If you don't show up", detail: "The hotel keeps the room price, and tourist tax the town charges on nights not stayed." },
    ]);
  });

  test("every step kind appears once, so it can key a list", () => {
    for (const tier of ["flex", "standard", "non_refundable"] as const) {
      const kinds = steps(tier, EARLY).map((s) => s.kind);
      expect(new Set(kinds).size).toBe(kinds.length);
    }
  });

  test("non-refundable: non-refundable, leaving early and no-show", () => {
    expect(steps("non_refundable", EARLY)).toEqual([
      {
        kind: "non_refundable",
        title: "Non-refundable",
        detail: "The room isn't refunded if you cancel. Tourist tax for nights you don't stay is.",
      },
      earlyStep,
      noShowStep,
    ]);
  });
});

describe("rules this release doesn't know", () => {
  test("every text says so, and none states a rule", () => {
    const unknown = { ...snapshot("flex"), policyVersion: "annex-b-2099-rev9" };
    expect(describePolicy(unknown, TZ, EARLY)).toEqual([UNKNOWN_RULES_LINE]);
    expect(describePolicySteps(unknown, TZ, EARLY).map((s) => s.detail)).toEqual([UNKNOWN_RULES_LINE]);
    expect(new Set(Object.values(policyRuleLines(unknown.policyVersion)))).toEqual(new Set([UNKNOWN_RULES_LINE]));
    expect(tierSummary("flex", unknown.policyVersion)).toBe(UNKNOWN_RULES_LINE);
    expect(tierSummary("non_refundable", unknown.policyVersion)).toBe(UNKNOWN_RULES_LINE);
  });
});

describe("no-show and leaving early, for guest and host", () => {
  test("guest and host hear the same rule: the room price is kept, the tourist tax goes back", () => {
    expect(NO_SHOW_GUEST_LINE).toBe(NO_SHOW_LINE);
    expect(NO_SHOW_HOST_LINE).toBe("The guest gets the tourist tax back. The room price isn't refunded.");
    expect(EARLY_DEPARTURE_HOST_LINE).toBe("If the guest leaves early, you decide whether to refund the nights they don't stay.");
  });

  test("the lines follow the booking's rules and its town", () => {
    expect(policyRuleLines("annex-b-2026-12-18-rev4")).toMatchObject({ noShow: NO_SHOW_LINE, noShowHost: NO_SHOW_HOST_LINE });
    expect(policyRuleLines("annex-b-2026-12-18-rev4", { taxesUnstayedNights: true })).toMatchObject({
      noShow: NO_SHOW_KEPT_LINE,
      noShowHost: "The room price isn't refunded, and neither is tourist tax your town charges on nights paid for but not stayed.",
    });
    expect(policyRuleLines("annex-b-2026-10-30-rev3")).toMatchObject({
      earlyDeparture: REV3.early,
      earlyDepartureHost: "If the guest leaves early, the next 7 nights are still charged.",
      noShowHost: "The guest gets no refund, tourist tax included.",
    });
  });

  test("keepsUnstayedTax: any night with tax the town charges when not stayed", () => {
    const night = { date: "2026-11-10", priceCents: 10000, touristTaxCents: 300 };
    expect(keepsUnstayedTax([night])).toBe(false);
    expect(keepsUnstayedTax([night, { ...night, unstayedTaxCents: 300 }])).toBe(true);
  });
});
