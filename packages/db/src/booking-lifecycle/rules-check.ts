/**
 * Two read-only checks on the cancellation rules, run daily by apps/web
 * (/api/cron/rules-check). Ids, versions and amounts only, never a name.
 */
import {
  calculateRefund,
  knowsPolicyVersion,
  policyRules,
  type CancellationTier,
  type NightValue,
  type PolicySnapshot,
  type RefundEvent,
  type RefundResult,
} from "@openbookings/pricing";
import type { Queryable } from "../index";

type StoredRoom = {
  booking_id: string;
  cancellation_tier: CancellationTier;
  check_in_at: Date;
  full_refund_until: Date | null;
  policy_version: string | null;
  nights: NightValue[];
  confirmed_at: Date | null;
};
const ROOM = `res.booking_id, res.cancellation_tier, res.check_in_at, res.full_refund_until, res.policy_version, res.nights, b.confirmed_at`;

const snapshotOf = (r: StoredRoom): PolicySnapshot => ({
  tier: r.cancellation_tier,
  confirmedAt: r.confirmed_at ?? r.check_in_at,
  checkInAt: r.check_in_at,
  fullRefundUntil: r.full_refund_until,
  policyVersion: r.policy_version,
});

/** `recalculatedCents` is null when this release doesn't have the booking's rules. */
export type RefundDifference = { refundId: string; bookingId: string; policyVersion: string | null; recordedCents: number; recalculatedCents: number | null };

/**
 * Every refund the rules decided, worked out again under the rules its booking
 * was made under. What was sent may be less than the rules say (an earlier
 * refund comes off it), never more. Refunds the host chose freely have no rule.
 *
 * shortcut: reads every refund on each run; limit it by date once that takes too long.
 */
export async function recheckRefunds(db: Queryable): Promise<{ checked: number; differences: RefundDifference[] }> {
  const { rows } = await db.query(
    `SELECT ${ROOM}, rf.id AS refund_id, rf.reason, rf.breakdown, rf.amount_cents::float8 AS amount_cents, res.cancelled_at,
            b.departed_early_on::text AS last_night
       FROM refunds rf JOIN reservations res ON res.id = rf.reservation_id JOIN bookings b ON b.id = res.booking_id
      WHERE rf.source = 'openbookings' AND rf.breakdown ? 'rule' AND res.check_in_at IS NOT NULL
      ORDER BY rf.created_at, rf.id`,
  );
  const differences: RefundDifference[] = [];
  for (const row of rows as (StoredRoom & { refund_id: string; reason: string; breakdown: RefundResult; amount_cents: number; cancelled_at: Date; last_night: string })[]) {
    const recorded = row.breakdown.refund;
    const event = {
      kind: row.reason,
      at: row.cancelled_at,
      lastNightStayed: row.last_night,
      // The hotel's choice within its range: the rules say how far it may go.
      roomRefundCents: recorded.accommodationCents,
    } as RefundEvent;
    const again = knowsPolicyVersion(row.policy_version) ? calculateRefund(snapshotOf(row), row.nights, event).refund : null;
    const same = again?.accommodationCents === recorded.accommodationCents && again.touristTaxCents === recorded.touristTaxCents;
    if (same && row.amount_cents <= recorded.totalCents) continue;
    differences.push({
      refundId: row.refund_id,
      bookingId: row.booking_id,
      policyVersion: row.policy_version,
      recordedCents: Math.max(recorded.totalCents, row.amount_cents),
      recalculatedCents: again?.totalCents ?? null,
    });
  }
  return { checked: rows.length, differences };
}

/** Each pair: what the booking's own rules refund, and what the next ones would. */
export type RulesComparison = {
  bookingId: string;
  from: string | null;
  to: string;
  /** Cancelled just after the first of the two free-cancellation deadlines. */
  lateCancellationCents: [number, number];
  /** Left after the first night, with no more refunded than the rules require. */
  earlyDepartureCents: [number, number];
  noShowCents: [number, number];
};

/** What announced rules would change for the bookings confirmed since `since`. Calculations only: nothing is refunded or written. */
export async function compareRules(db: Queryable, to: string, since: Date): Promise<RulesComparison[]> {
  const { rows } = await db.query(
    `SELECT ${ROOM} FROM reservations res JOIN bookings b ON b.id = res.booking_id
      WHERE b.confirmed_at >= $1 AND res.check_in_at IS NOT NULL AND res.policy_version IS DISTINCT FROM $2
      ORDER BY b.confirmed_at, res.booking_id, res.id`,
    [since, to],
  );
  const { freeCancellationHours } = policyRules(to);
  const bookings = new Map<string, RulesComparison>();
  for (const row of rows as StoredRoom[]) {
    if (!knowsPolicyVersion(row.policy_version)) continue;
    const own = snapshotOf(row);
    const next: PolicySnapshot = {
      ...own,
      policyVersion: to,
      fullRefundUntil: own.tier === "non_refundable" ? null : new Date(own.checkInAt.getTime() - freeCancellationHours[own.tier] * 3_600_000),
    };
    const deadline = Math.min(...[own, next].map((s) => (s.fullRefundUntil ?? s.checkInAt).getTime()));
    const sum = bookings.get(row.booking_id) ?? {
      bookingId: row.booking_id, from: row.policy_version, to, lateCancellationCents: [0, 0], earlyDepartureCents: [0, 0], noShowCents: [0, 0],
    };
    [own, next].forEach((snapshot, i) => {
      const refund = (event: RefundEvent) => calculateRefund(snapshot, row.nights, event).refund.totalCents;
      sum.lateCancellationCents[i]! += refund({ kind: "guest_cancellation", at: new Date(deadline + 1) });
      sum.noShowCents[i]! += refund({ kind: "no_show" });
      if (row.nights.length > 1) sum.earlyDepartureCents[i]! += refund({ kind: "early_departure", lastNightStayed: row.nights[0]!.date });
    });
    bookings.set(row.booking_id, sum);
  }
  return [...bookings.values()];
}
