import {
  describePolicy,
  knowsPolicyVersion,
  policyRuleLines,
  policyRules,
  TIER_LABELS,
  tierSummary,
  type CancellationTier,
} from "@openbookings/pricing";
import { currentRules, rulesReplacedOn } from "./knowledge";

/** A reserved room's cancellation fields, as the support lookups return them. */
export type RoomPolicyFields = {
  /** The snapshot taken at booking; for a booking still pending, what it would get now. */
  cancellation_tier: CancellationTier;
  check_in_at: string | null;
  full_refund_until: string | null;
  cancelled_at: string | null;
  /** The Annex B version the room was booked under. Null = rev. 2, before versions were kept; left out = the current one. */
  policy_version?: string | null;
  /** The town also taxes this room's nights when not stayed. */
  keeps_unstayed_tax?: boolean;
};

/** Said with a booking under the older rules, because the help and legal texts describe today's. */
function olderRulesNote(policyVersion: string | null): string | null {
  const { earlyDeparture } = policyRules(policyVersion);
  const replacedOn = rulesReplacedOn(policyVersion);
  if (!replacedOn) return null;
  const note = `This booking was made before ${replacedOn} and keeps the rules it was made under. The lines here are its rules; the help docs and legal texts describe the current ones, which don't apply to it.`;
  if (earlyDeparture.kind !== "nights_kept") return note;
  const { nights } = earlyDeparture;
  return `${note} Leaving early under these rules: no room price has to be refunded for the first ${nights} nights not stayed, so a guest who leaves ${nights} or fewer nights early gets none of the room price back, unless the hotel chooses to refund it.`;
}

const date = (v: string | null) => (v === null ? null : new Date(v));

/**
 * What the bot may say about a room's cancellation terms: the Annex B tier,
 * its rule in one line, and, once the booking has its snapshot, the exact
 * deadlines in the property's time zone. Grounded only in stored facts.
 */
export function policyView(room: RoomPolicyFields, timeZone: string, confirmedAt: string | null, now: Date) {
  const checkInAt = date(room.check_in_at);
  // A snapshot always has its version; without a snapshot the booking gets today's rules.
  const policyVersion = !checkInAt || room.policy_version === undefined ? currentRules() : room.policy_version;
  const tier = TIER_LABELS[room.cancellation_tier];
  if (!knowsPolicyVersion(policyVersion)) {
    return {
      tier,
      unknown_rules: "The rules this booking was made under can't be read right now. Give no rule, deadline or amount for it, and call escalate_to_human.",
      cancelled_at: room.cancelled_at,
    };
  }
  const olderRules = olderRulesNote(policyVersion);
  const o = { taxesUnstayedNights: room.keeps_unstayed_tax === true };
  const rules = policyRuleLines(policyVersion, o);
  const deadlines = checkInAt
    ? describePolicy(
        {
          tier: room.cancellation_tier,
          confirmedAt: date(confirmedAt) ?? checkInAt,
          checkInAt,
          fullRefundUntil: date(room.full_refund_until),
          policyVersion,
        },
        timeZone,
        now,
        o,
      )
    : null;
  return {
    tier,
    terms: tierSummary(room.cancellation_tier, policyVersion),
    deadlines,
    no_show: rules.noShow,
    leaving_early: rules.earlyDeparture,
    tourist_tax: rules.touristTax,
    ...(olderRules && { older_rules: olderRules }),
    cancelled_at: room.cancelled_at,
  };
}
