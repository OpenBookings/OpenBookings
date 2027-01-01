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
  policy_version: string | null;
  nights: NightValue[];
  confirmed_at: Date | null;
};
const ROOM = `res.booking_id, res.cancellation_tier, res.check_in_at, res.policy_version, res.nights, b.confirmed_at`;

/** The room under `policyVersion`. The deadline follows from those rules, so one stored wrongly shows. */
function snapshotUnder(r: StoredRoom, policyVersion: string | null): PolicySnapshot {
  const { freeCancellationHours } = policyRules(policyVersion);
  const tier = r.cancellation_tier;
  return {
    tier,
    confirmedAt: r.confirmed_at ?? r.check_in_at,
    checkInAt: r.check_in_at,
    fullRefundUntil: tier === "non_refundable" ? null : new Date(r.check_in_at.getTime() - freeCancellationHours[tier] * 3_600_000),
    policyVersion,
  };
}

export type RefundDifference = {
  /** Null = the rules refund something, and no refund was recorded. */
  refundId: string | null;
  bookingId: string;
  reservationId: string;
  policyVersion: string | null;
  recordedCents: number;
  /** Null = it can't be worked out: this release doesn't have the booking's rules, or the room's data doesn't fit the refund. */
  recalculatedCents: number | null;
};

type Outcome = StoredRoom & {
  reservation_id: string;
  cancelled_at: Date | null;
  last_night: string | null;
  kind: RefundEvent["kind"];
  refund_id: string | null;
  breakdown: RefundResult | null;
  room_cents: number;
  tax_cents: number;
  free_form_cents: number;
};

/**
 * Every room that was cancelled, not shown up for or left early, with its
 * refund worked out again under the rules its booking was made under. A room
 * without a refund counts as 0. What was sent may only be less than the rules
 * say by what the booking got back outside them (a goodwill refund, say), once
 * for all its rooms together.
 *
 * Left out: a booking an admin changed by hand, which ignores the rules, and a
 * room without a refund when nothing says who cancelled it.
 *
 * shortcut: reads every such room on each run; limit it by date once that takes too long.
 */
export async function recheckRefunds(db: Queryable): Promise<{ checked: number; differences: RefundDifference[] }> {
  const { rows } = await db.query(
    `SELECT * FROM (
       SELECT ${ROOM}, res.id AS reservation_id, res.cancelled_at, b.departed_early_on::text AS last_night,
              rf.id AS refund_id, rf.breakdown, rf.created_at AS refunded_at,
              COALESCE(rf.accommodation_cents, 0)::float8 AS room_cents, COALESCE(rf.tourist_tax_cents, 0)::float8 AS tax_cents,
              (SELECT COALESCE(SUM(o.amount_cents), 0)::float8 FROM refunds o
                WHERE o.booking_id = b.id AND (o.breakdown ? 'rule') IS NOT TRUE) AS free_form_cents,
              COALESCE(rf.reason::text, CASE
                WHEN res.cancelled_at IS NOT NULL THEN
                  (SELECT e.actor_kind || '_cancellation' FROM booking_events e
                    WHERE e.booking_id = b.id AND e.kind = 'rooms_cancelled' AND e.actor_kind IN ('guest', 'host')
                      AND e.data->'reservationIds' ? res.id::text LIMIT 1)
                WHEN b.status = 'no_show' THEN 'no_show'
                WHEN b.departed_early_on IS NOT NULL THEN 'early_departure' END) AS kind
         FROM reservations res JOIN bookings b ON b.id = res.booking_id
         LEFT JOIN refunds rf ON rf.reservation_id = res.id AND rf.source = 'openbookings' AND rf.breakdown ? 'rule'
        WHERE res.check_in_at IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM booking_events e
                           WHERE e.booking_id = b.id AND e.kind LIKE 'forced\\_%' AND e.kind <> 'forced_refund_status')
     ) outcome WHERE kind IS NOT NULL ORDER BY refunded_at NULLS LAST, reservation_id`,
  );
  const differences: RefundDifference[] = [];
  const freeFormLeft = new Map<string, number>();
  for (const row of rows as Outcome[]) {
    const recorded = row.breakdown?.refund;
    const again = recalculate(row)?.refund;
    const sentCents = row.room_cents + row.tax_cents;
    const short = again ? again.totalCents - sentCents : 0;
    const freeForm = freeFormLeft.get(row.booking_id) ?? row.free_form_cents;
    const same =
      again !== undefined &&
      (!recorded || (again.accommodationCents === recorded.accommodationCents && again.touristTaxCents === recorded.touristTaxCents)) &&
      row.room_cents <= again.accommodationCents &&
      row.tax_cents <= again.touristTaxCents &&
      short <= freeForm;
    if (same) {
      freeFormLeft.set(row.booking_id, freeForm - short);
      continue;
    }
    differences.push({
      refundId: row.refund_id,
      bookingId: row.booking_id,
      reservationId: row.reservation_id,
      policyVersion: row.policy_version,
      recordedCents: sentCents,
      recalculatedCents: again?.totalCents ?? null,
    });
  }
  return { checked: rows.length, differences };
}

/** Undefined when it can't be: one such room must not keep the others from being checked. */
function recalculate(row: Outcome): RefundResult | undefined {
  const event = {
    kind: row.kind,
    at: row.cancelled_at,
    lastNightStayed: row.last_night,
    // The hotel's choice within its range: the rules say how far it may go.
    roomRefundCents: row.breakdown?.refund.accommodationCents ?? 0,
  } as RefundEvent;
  try {
    return calculateRefund(snapshotUnder(row, row.policy_version), row.nights, event);
  } catch {
    return undefined;
  }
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
  const bookings = new Map<string, RulesComparison>();
  for (const row of rows as StoredRoom[]) {
    if (!knowsPolicyVersion(row.policy_version)) continue;
    const own = snapshotUnder(row, row.policy_version);
    const next = snapshotUnder(row, to);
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
