/**
 * The words hosts and guests see for a cancellation policy. Kept next to the
 * calculator so the sentences and the maths can't drift apart.
 */
import {
  NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT,
  type CancellationTier,
  type NightValue,
  type PolicySnapshot,
} from "./cancellation";
import {
  knowsPolicyVersion,
  LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS,
  POLICY_VERSION,
  policyRules,
  policyVersionOf,
  type PolicyVersion,
} from "./policy-rules";

/** A free-cancellation window in words: 24 → "24 hours", 168 → "7 days". */
export function formatCancellationWindow(hours: number): string {
  if (hours > 24 && hours % 24 === 0) return `${hours / 24} days`;
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

export const TIER_LABELS: Record<CancellationTier, string> = {
  flex: "Flex",
  standard: "Standard",
  non_refundable: "Non-refundable",
};

/** Said instead of a rule when a booking has a version this release doesn't have. */
export const UNKNOWN_RULES_LINE = "We can't show this booking's cancellation rules right now.";

/** A tier in one line, in the words of a booking's rules. */
export function tierSummary(tier: CancellationTier, version: string | null): string {
  if (!knowsPolicyVersion(version)) return UNKNOWN_RULES_LINE;
  if (tier === "non_refundable") return "The room price isn't refunded if you cancel.";
  const hours = policyRules(version).freeCancellationHours[tier];
  return `Free cancellation until ${formatCancellationWindow(hours)} before check-in. After that, the room price isn't refunded.`;
}

/** The tiers as they are now; for a booking, `tierSummary`. */
export const TIER_SUMMARIES: Record<CancellationTier, string> = {
  flex: tierSummary("flex", POLICY_VERSION),
  standard: tierSummary("standard", POLICY_VERSION),
  non_refundable: tierSummary("non_refundable", POLICY_VERSION),
};

/** Annex B B.5.2: the hotel decides what to refund of the nights not stayed. */
export const EARLY_DEPARTURE_LINE = "If you leave early, the hotel decides whether to refund the nights you don't stay.";
/** The same rule as EARLY_DEPARTURE_LINE, said to the host. */
export const EARLY_DEPARTURE_HOST_LINE = "If the guest leaves early, you decide whether to refund the nights they don't stay.";

/** The Non-refundable rule (Annex B B.4) as a host reads it next to the refundable choice. */
export const NON_REFUNDABLE_PAIRING_LINE =
  `Can be the room's only rate. Next to a refundable rate with the same meals, price it lower: we recommend at least ${NON_REFUNDABLE_RECOMMENDED_DISCOUNT_PERCENT}% less.`;
/** Annex B B.5.3: tourist tax follows the stay. */
export const TOURIST_TAX_LINE = "Tourist tax is refunded for every night you don't stay, also if you don't show up.";
/** Annex B B.5.1: a no-show keeps the room price, not the tax. */
export const NO_SHOW_LINE = "If you don't show up, the room price isn't refunded. The tourist tax is.";
/** The same rule as NO_SHOW_LINE, said to the host marking a guest as a no-show. */
export const NO_SHOW_HOST_LINE = "The guest gets the tourist tax back. The room price isn't refunded.";

/**
 * The same three rules where the town also charges tourist tax on nights paid
 * for but not stayed (a tourist tax rule with `taxesUnstayedNights`). A stay
 * can cross a rule change, so only some of its nights may carry that tax: these
 * lines speak of that tax, never of all of it.
 */
export const TOURIST_TAX_KEPT_LINE =
  "The town here also charges tourist tax on nights that are paid for but not stayed. If you leave early or don't show up, that tax is refunded only for nights the hotel refunds.";
/** For texts that cover every property, such as the guest help page. */
export const UNSTAYED_TAX_EXCEPTION_LINE =
  "Some towns also charge tourist tax on nights paid for but not stayed. The property page and checkout say when that applies; then that tax is refunded only for nights the hotel refunds.";
export const NO_SHOW_KEPT_LINE = "If you don't show up, the room price isn't refunded, and neither is tourist tax the town charges on nights not stayed.";
export const NO_SHOW_HOST_KEPT_LINE =
  "The room price isn't refunded, and neither is tourist tax your town charges on nights paid for but not stayed.";

type RuleLines = Record<"earlyDeparture" | "earlyDepartureHost" | "touristTax" | "noShow" | "noShowHost", string>;

/** The rules' words for a booking made under Annex B rev. 3 (before 18 Dec 2026). */
const REV3_LINES: RuleLines = {
  earlyDeparture: `If you leave early, the next ${LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS} nights are charged and any nights after that are refunded.`,
  earlyDepartureHost: `If the guest leaves early, the next ${LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS} nights are still charged.`,
  touristTax: "Tourist tax is refunded for nights you don't stay, unless you don't show up.",
  noShow: "If you don't show up, nothing is refunded, tourist tax included.",
  noShowHost: "The guest gets no refund, tourist tax included.",
};

/** Whether the town of the property charges tourist tax on nights paid for but not stayed. */
export type UnstayedNightsTax = { taxesUnstayedNights?: boolean };

/** Whether any of a booked room's nights carry tax the town charges even when not stayed. */
export function keepsUnstayedTax(nights: Pick<NightValue, "date" | "unstayedTaxCents">[]): boolean {
  return nights.some((n) => (n.unstayedTaxCents ?? 0) > 0);
}

const UNKNOWN_LINES: RuleLines = {
  earlyDeparture: UNKNOWN_RULES_LINE,
  earlyDepartureHost: UNKNOWN_RULES_LINE,
  touristTax: UNKNOWN_RULES_LINE,
  noShow: UNKNOWN_RULES_LINE,
  noShowHost: UNKNOWN_RULES_LINE,
};

/** Each version's rules in words, next to its row in policy-rules.ts. */
const RULE_LINES: Readonly<Record<PolicyVersion, (townTaxes: boolean) => RuleLines>> = {
  "annex-b-2026-10-30-rev2": () => REV3_LINES,
  "annex-b-2026-10-30-rev3": () => REV3_LINES,
  "annex-b-2026-12-18-rev4": (townTaxes) => ({
    earlyDeparture: EARLY_DEPARTURE_LINE,
    earlyDepartureHost: EARLY_DEPARTURE_HOST_LINE,
    touristTax: townTaxes ? TOURIST_TAX_KEPT_LINE : TOURIST_TAX_LINE,
    noShow: townTaxes ? NO_SHOW_KEPT_LINE : NO_SHOW_LINE,
    noShowHost: townTaxes ? NO_SHOW_HOST_KEPT_LINE : NO_SHOW_HOST_LINE,
  }),
};

/**
 * What happens if the guest leaves early or doesn't show up, and to the
 * tourist tax, in the words of the rules the booking was made under.
 */
export function policyRuleLines(version: string | null, o: UnstayedNightsTax = {}): RuleLines {
  const known = policyVersionOf(version);
  if (!known) return UNKNOWN_LINES;
  return RULE_LINES[known](o.taxesUnstayedNights === true);
}

export const REFUND_TIMING_LINE =
  "Refunds usually show on your statement within 5 to 10 business days, depending on your bank.";

const deadlineFormatters = new Map<string, Intl.DateTimeFormat>();

function deadlineParts(d: Date, timeZone: string) {
  let f = deadlineFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    deadlineFormatters.set(timeZone, f);
  }
  const parts = f.formatToParts(d);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    weekday: get("weekday"),
    day: get("day"),
    month: get("month"),
    year: get("year"),
    time: `${get("hour")}:${get("minute")}`,
  };
}

/** "Tue 3 Nov 2026, 15:00", in the property's time zone. */
export function formatDeadline(d: Date, timeZone: string): string {
  const p = deadlineParts(d, timeZone);
  return `${p.weekday} ${p.day} ${p.month} ${p.year}, ${p.time}`;
}

/**
 * The policy as sentences with exact local deadlines. Deadlines that have
 * already passed at `now` are left out.
 */
export function describePolicy(s: PolicySnapshot, timeZone: string, now: Date, o: UnstayedNightsTax = {}): string[] {
  if (!knowsPolicyVersion(s.policyVersion)) return [UNKNOWN_RULES_LINE];
  const lines: string[] = [];
  if (s.tier === "non_refundable") {
    lines.push("This rate is non-refundable.");
  } else if (s.fullRefundUntil && s.fullRefundUntil.getTime() > now.getTime()) {
    lines.push(
      `Free cancellation until ${formatDeadline(s.fullRefundUntil, timeZone)}.`,
      "After that, the room price isn't refunded.",
    );
  } else {
    lines.push("If you cancel now, the room price isn't refunded.");
  }
  const rules = policyRuleLines(s.policyVersion, o);
  lines.push(rules.earlyDeparture, rules.touristTax, rules.noShow);
  return lines;
}

export type PolicyStep = {
  kind: "free" | "after" | "early_departure" | "no_show" | "non_refundable";
  title: string;
  detail: string;
  /** `free` steps only: the deadline as an ISO instant, to compare across rooms. */
  until?: string;
  /** `free` steps only: the deadline as the title words it, e.g. "Thu 10 Dec, 14:00". */
  deadlineLabel?: string;
};

/** Leaving early and not showing up, as the last two steps (Annex B B.5.1–B.5.3). */
function staySteps(s: PolicySnapshot, o: UnstayedNightsTax): PolicyStep[] {
  const { earlyDeparture, noShowTax, townTaxKept } = policyRules(s.policyVersion);
  const kept = townTaxKept && o.taxesUnstayedNights === true;
  return [
    {
      kind: "early_departure",
      title: "If you leave early",
      detail: earlyDeparture.kind === "nights_kept"
        ? `The next ${earlyDeparture.nights} nights are charged and any nights after that are refunded.`
        : kept
          ? "The hotel decides whether to refund the nights you don't stay. Tourist tax the town charges on nights not stayed is refunded only for nights it refunds."
          : "The hotel decides whether to refund the nights you don't stay. Tourist tax for them is refunded.",
    },
    {
      kind: "no_show",
      title: "If you don't show up",
      detail: noShowTax === "kept"
        ? "The hotel keeps the full amount."
        : kept
          ? "The hotel keeps the room price, and tourist tax the town charges on nights not stayed."
          : "The hotel keeps the room price. Tourist tax is refunded.",
    },
  ];
}

/**
 * The policy as a timeline of steps, for the checkout schedule. Words and
 * dates only, no amounts. A passed free-cancellation deadline drops that step.
 */
export function describePolicySteps(s: PolicySnapshot, timeZone: string, now: Date, o: UnstayedNightsTax = {}): PolicyStep[] {
  if (!knowsPolicyVersion(s.policyVersion)) return [{ kind: "after", title: "Cancellation", detail: UNKNOWN_RULES_LINE }];
  if (s.tier === "non_refundable") {
    return [
      {
        kind: "non_refundable",
        title: "Non-refundable",
        detail: "The room isn't refunded if you cancel. Tourist tax for nights you don't stay is.",
      },
      ...staySteps(s, o),
    ];
  }
  const steps: PolicyStep[] = [];
  if (s.fullRefundUntil && s.fullRefundUntil.getTime() > now.getTime()) {
    const p = deadlineParts(s.fullRefundUntil, timeZone);
    const deadlineLabel = `${p.weekday} ${p.day} ${p.month}, ${p.time}`;
    steps.push({
      kind: "free",
      title: `Free until ${deadlineLabel}`,
      detail: "Cancel before then and you get everything you paid back.",
      until: s.fullRefundUntil.toISOString(),
      deadlineLabel,
    });
  }
  steps.push({
    kind: "after",
    title: "After that",
    detail: "The room isn't refunded. Tourist tax for nights you don't stay is.",
  });
  steps.push(...staySteps(s, o));
  return steps;
}
