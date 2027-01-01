import { describe, expect, test } from "bun:test";
import {
  buildPolicySnapshot,
  calculateRefund,
  knowsPolicyVersion,
  POLICY_VERSION,
  POLICY_VERSIONS,
  policyRuleLines,
  policyRules,
  tierSummary,
  UnknownPolicyVersionError,
  type CancellationTier,
  type NightValue,
  type PolicyVersion,
  type RefundEvent,
} from "./index";

/**
 * What each version of the rules gives, in fixed amounts. A booking keeps the
 * rules it was made under, so an amount here never changes: a new rule is a
 * new version (CLAUDE.md, "Changing a rule that bookings already have").
 */

const UNKNOWN = "annex-b-2099-rev9";

const snapshot = (policyVersion: string, tier: CancellationTier = "flex") =>
  buildPolicySnapshot({
    tier,
    timeZone: "Europe/Amsterdam",
    checkInTime: "15:00",
    arrivalDate: "2027-02-01",
    confirmedAt: new Date("2026-12-01T10:00:00Z"),
    policyVersion,
  });

/** 10 nights from 1 February 2027. `town`: it charges the tax on nights not stayed too. */
const stay = (town = false): NightValue[] =>
  Array.from({ length: 10 }, (_, i) => ({
    date: `2027-02-${String(i + 1).padStart(2, "0")}`,
    priceCents: 10_000,
    touristTaxCents: 300,
    ...(town && { unstayedTaxCents: 300 }),
  }));

const leftEarly = (roomRefundCents?: number): RefundEvent => ({ kind: "early_departure", lastNightStayed: "2027-02-02", roomRefundCents });
const guestCancels = (at: string): RefundEvent => ({ kind: "guest_cancellation", at: new Date(at) });

const EVENTS = {
  noShow: { event: { kind: "no_show" } },
  noShowTown: { event: { kind: "no_show" }, town: true },
  leftEarly: { event: leftEarly() },
  leftEarlyChosen: { event: leftEarly(20_000) },
  leftEarlyChosenTown: { event: leftEarly(20_000), town: true },
  onDeadline: { event: guestCancels("2027-01-31T14:00:00Z") },
  pastDeadline: { event: guestCancels("2027-01-31T14:00:01Z") },
  standardOnDeadline: { event: guestCancels("2027-01-25T14:00:00Z"), tier: "standard" },
  standardPastDeadline: { event: guestCancels("2027-01-25T14:00:01Z"), tier: "standard" },
  nonRefundable: { event: guestCancels("2027-01-25T14:00:00Z"), tier: "non_refundable" },
  hostCancels: { event: { kind: "host_cancellation" } },
} satisfies Record<string, { event: RefundEvent; town?: boolean; tier?: CancellationTier }>;

/** Room price and tourist tax back, cents. */
type Back = [roomPrice: number, touristTax: number];
type Lines = ReturnType<typeof policyRuleLines>;

const REV3_AMOUNTS: Record<keyof typeof EVENTS, Back> = {
  noShow: [0, 0],
  noShowTown: [0, 0],
  leftEarly: [10_000, 2_400],
  leftEarlyChosen: [20_000, 2_400],
  leftEarlyChosenTown: [20_000, 2_400],
  onDeadline: [100_000, 3_000],
  pastDeadline: [0, 3_000],
  standardOnDeadline: [100_000, 3_000],
  standardPastDeadline: [0, 3_000],
  nonRefundable: [0, 3_000],
  hostCancels: [100_000, 3_000],
};
const REV3_LINES: Lines = {
  earlyDeparture: "If you leave early, the next 7 nights are charged and any nights after that are refunded.",
  earlyDepartureHost: "If the guest leaves early, the next 7 nights are still charged.",
  touristTax: "Tourist tax is refunded for nights you don't stay, unless you don't show up.",
  noShow: "If you don't show up, nothing is refunded, tourist tax included.",
  noShowHost: "The guest gets no refund, tourist tax included.",
};
const REV3 = { amounts: REV3_AMOUNTS, lines: REV3_LINES, linesTown: REV3_LINES };

const FIXED: Record<PolicyVersion, { amounts: Record<keyof typeof EVENTS, Back>; lines: Lines; linesTown: Lines }> = {
  "annex-b-2026-10-30-rev2": REV3,
  "annex-b-2026-10-30-rev3": REV3,
  "annex-b-2026-12-18-rev4": {
    amounts: {
      noShow: [0, 3_000],
      noShowTown: [0, 0],
      leftEarly: [0, 2_400],
      leftEarlyChosen: [20_000, 2_400],
      leftEarlyChosenTown: [20_000, 600],
      onDeadline: [100_000, 3_000],
      pastDeadline: [0, 3_000],
      standardOnDeadline: [100_000, 3_000],
      standardPastDeadline: [0, 3_000],
      nonRefundable: [0, 3_000],
      hostCancels: [100_000, 3_000],
    },
    lines: {
      earlyDeparture: "If you leave early, the hotel decides whether to refund the nights you don't stay.",
      earlyDepartureHost: "If the guest leaves early, you decide whether to refund the nights they don't stay.",
      touristTax: "Tourist tax is refunded for every night you don't stay, also if you don't show up.",
      noShow: "If you don't show up, the room price isn't refunded. The tourist tax is.",
      noShowHost: "The guest gets the tourist tax back. The room price isn't refunded.",
    },
    linesTown: {
      earlyDeparture: "If you leave early, the hotel decides whether to refund the nights you don't stay.",
      earlyDepartureHost: "If the guest leaves early, you decide whether to refund the nights they don't stay.",
      touristTax:
        "The town here also charges tourist tax on nights that are paid for but not stayed. If you leave early or don't show up, that tax is refunded only for nights the hotel refunds.",
      noShow: "If you don't show up, the room price isn't refunded, and neither is tourist tax the town charges on nights not stayed.",
      noShowHost: "The room price isn't refunded, and neither is tourist tax your town charges on nights paid for but not stayed.",
    },
  },
};

for (const version of POLICY_VERSIONS) {
  describe(version, () => {
    for (const [name, back] of Object.entries(FIXED[version].amounts) as [keyof typeof EVENTS, Back][]) {
      test(`${name}: ${back[0]} room price and ${back[1]} tourist tax back`, () => {
        const { event, town, tier }: { event: RefundEvent; town?: boolean; tier?: CancellationTier } = EVENTS[name];
        const { refund } = calculateRefund(snapshot(version, tier), stay(town), event);
        expect([refund.accommodationCents, refund.touristTaxCents]).toEqual(back);
      });
    }

    test("the words of its rules", () => {
      expect(policyRuleLines(version)).toEqual(FIXED[version].lines);
      expect(policyRuleLines(version, { taxesUnstayedNights: true })).toEqual(FIXED[version].linesTown);
    });
  });
}

describe("policyRules", () => {
  test("a booking stored without a version was made under rev. 2", () => {
    expect(policyRules("")).toBe(policyRules("annex-b-2026-10-30-rev2"));
    expect(policyRules(null)).toBe(policyRules("annex-b-2026-10-30-rev2"));
    expect(knowsPolicyVersion(null)).toBe(true);
  });

  test("a version it doesn't know stops the calculation", () => {
    expect(knowsPolicyVersion(UNKNOWN)).toBe(false);
    expect(knowsPolicyVersion("toString")).toBe(false);
    expect(() => policyRules(UNKNOWN)).toThrow(UnknownPolicyVersionError);
    expect(() => snapshot(UNKNOWN)).toThrow(UnknownPolicyVersionError);
    expect(() => calculateRefund({ ...snapshot(POLICY_VERSION), policyVersion: UNKNOWN }, stay(), { kind: "no_show" })).toThrow(
      UnknownPolicyVersionError,
    );
  });

  test("rows are listed oldest first; one after the current row is released but not in use yet", () => {
    const current = POLICY_VERSIONS.indexOf(POLICY_VERSION);
    POLICY_VERSIONS.forEach((v, i) => expect(policyRules(v).replacedOn === null).toBe(i >= current));
  });

  test("tierSummary: a tier in the words of a version", () => {
    expect(tierSummary("standard", "annex-b-2026-10-30-rev3")).toBe(
      "Free cancellation until 7 days before check-in. After that, the room price isn't refunded.",
    );
    expect(tierSummary("non_refundable", null)).toBe("The room price isn't refunded if you cancel.");
  });
});
