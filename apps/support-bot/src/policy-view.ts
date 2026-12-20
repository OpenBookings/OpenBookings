import {
  describePolicy,
  POLICY_VERSION,
  policyRuleLines,
  TIER_LABELS,
  TIER_SUMMARIES,
  type CancellationTier,
} from "@openbookings/pricing";

/** A reserved room's cancellation fields, as the support lookups return them. */
export type RoomPolicyFields = {
  /** The snapshot taken at booking; for a booking still pending, what it would get now. */
  cancellation_tier: CancellationTier;
  check_in_at: string | null;
  full_refund_until: string | null;
  cancelled_at: string | null;
  /** The Annex B version the room was booked under. Null or left out = the current one (a pending booking). */
  policy_version?: string | null;
  /** The town also taxes this room's nights when not stayed. */
  keeps_unstayed_tax?: boolean;
};

const date = (v: string | null) => (v === null ? null : new Date(v));

/**
 * What the bot may say about a room's cancellation terms: the Annex B tier,
 * its rule in one line, and, once the booking has its snapshot, the exact
 * deadlines in the property's time zone. Grounded only in stored facts.
 */
export function policyView(room: RoomPolicyFields, timeZone: string, confirmedAt: string | null, now: Date) {
  const checkInAt = date(room.check_in_at);
  // A snapshot always has its version; without a snapshot the booking gets today's rules.
  const policyVersion = !checkInAt || room.policy_version === undefined ? POLICY_VERSION : (room.policy_version ?? "");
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
    tier: TIER_LABELS[room.cancellation_tier],
    terms: TIER_SUMMARIES[room.cancellation_tier],
    deadlines,
    no_show: rules.noShow,
    leaving_early: rules.earlyDeparture,
    tourist_tax: rules.touristTax,
    cancelled_at: room.cancelled_at,
  };
}
