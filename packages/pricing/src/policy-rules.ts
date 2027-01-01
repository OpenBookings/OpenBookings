/**
 * The rules of every version of Annex B, one row per version. A booking keeps
 * the rules it was made under: it stores its version, and everything that
 * works out or words a rule reads that version's row.
 *
 * Never edit a row: bookings already have it. A new rule is a new row
 * (CLAUDE.md, "Changing a rule that bookings already have").
 */
import type { PropertyCancellationTier } from "./cancellation";

/** Oldest first. One after `POLICY_VERSION` is released; the Host Agreement in force says if it is in use. */
export const POLICY_VERSIONS = ["annex-b-2026-10-30-rev2", "annex-b-2026-10-30-rev3", "annex-b-2026-12-18-rev4"] as const;
export type PolicyVersion = (typeof POLICY_VERSIONS)[number];

/** The rules a booking made now gets while the legal texts are in the repository. Ask `policyInForce` (@openbookings/legal). */
export const POLICY_VERSION: PolicyVersion = "annex-b-2026-12-18-rev4";

export type PolicyRules = {
  /** "18 December 2026": bookings made before it keep this row. Null = not replaced in this release. */
  replacedOn: string | null;
  /** Annex B B.2: how long before check-in a refundable booking can still be cancelled for free. */
  freeCancellationHours: Readonly<Record<PropertyCancellationTier, number>>;
  /** B.5.2, the room price of the nights not stayed: the hotel decides, or it keeps the first `nights` of them. */
  earlyDeparture: { kind: "hotel_decides" } | { kind: "nights_kept"; nights: number };
  /** B.5.3: the tourist tax after a no-show. */
  noShowTax: "refunded" | "kept";
  /** B.5.3: tax the town charges on nights not stayed is kept with their room price. */
  townTaxKept: boolean;
};

/** Annex B rev. 3 B.5.2 and before: the unused nights a hotel kept when a guest left early. */
export const LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS = 7;

const BEFORE_REV4: PolicyRules = {
  replacedOn: "18 December 2026",
  freeCancellationHours: { flex: 24, standard: 7 * 24 },
  earlyDeparture: { kind: "nights_kept", nights: LEGACY_EARLY_DEPARTURE_KEPT_NIGHTS },
  noShowTax: "kept",
  townTaxKept: false,
};

const RULES: Readonly<Record<PolicyVersion, PolicyRules>> = {
  "annex-b-2026-10-30-rev2": BEFORE_REV4,
  "annex-b-2026-10-30-rev3": BEFORE_REV4,
  "annex-b-2026-12-18-rev4": {
    replacedOn: null,
    freeCancellationHours: { flex: 24, standard: 7 * 24 },
    earlyDeparture: { kind: "hotel_decides" },
    noShowTax: "refunded",
    townTaxKept: true,
  },
};

/** A booking has rules this release doesn't have: it must not be worked out with others. */
export class UnknownPolicyVersionError extends Error {
  constructor(readonly version: string) {
    super(`Unknown policy version "${version}"`);
    this.name = "UnknownPolicyVersionError";
  }
}

/** The version a stored value stands for, or null when this release doesn't have it. Bookings stored without one were made under rev. 2. */
export function policyVersionOf(stored: string | null): PolicyVersion | null {
  if (!stored) return "annex-b-2026-10-30-rev2";
  return POLICY_VERSIONS.find((v) => v === stored) ?? null;
}

export function knowsPolicyVersion(version: string | null): boolean {
  return policyVersionOf(version) !== null;
}

/** The rules of a stored version. Throws `UnknownPolicyVersionError` rather than guess. */
export function policyRules(version: string | null): PolicyRules {
  const known = policyVersionOf(version);
  if (!known) throw new UnknownPolicyVersionError(version ?? "");
  return RULES[known];
}
