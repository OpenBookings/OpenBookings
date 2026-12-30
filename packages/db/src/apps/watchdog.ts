/**
 * The core side of "a booking never silently fails to reach the hotel" (spec
 * anti-goal; R28). The app reports each booking's delivery, but an app that is
 * down, stuck or losing reports would leave a booking pending forever with
 * nobody told. A scheduled job (apps/business/app/api/cron/app-delivery-watchdog)
 * runs these:
 *
 *   flagUnconfirmedDeliveries  a booking the app should have by now (its last
 *                              change, or the connection, is over 30 minutes
 *                              old) whose delivery row is missing, pending or
 *                              retrying becomes needs_attention.
 *   unmailedAlerts             needs_attention rows whose mail never went out
 *                              (the process died between the report's commit
 *                              and its mail, or the mail failed), to mail.
 *
 * One mail per move into needs_attention: a sender claims the row first
 * (claimAlert sets `mail_claimed_at`), then says the mail went out
 * (markAlertMailed sets `mailed_at`) or failed (releaseAlert drops the claim).
 * A claim nobody settled runs out after ALERT_CLAIM_MINUTES, so a process that
 * dies halfway costs at worst a second mail, never the only one. All of it is
 * cleared when the row leaves needs_attention (recordDelivery).
 */
import type { Queryable } from "../reservation-policy";
import { DELIVERY_EVENT_KINDS } from "./feed";
import { STAY_FOR_APP_SQL } from "./installations";

/** How long the app has to confirm a booking change before the hotel is told. */
export const DELIVERY_DEADLINE_MINUTES = 30;
/** A needs_attention row younger than this is left to the route that just stored it. */
const ROUTE_GRACE_MINUTES = 2;
/** How long a claim on a mail holds; far longer than sending one takes. */
const ALERT_CLAIM_MINUTES = 10;

/** Boolean: nobody holds the claim on delivery row `t`'s mail at `now`. */
const UNCLAIMED_SQL = (t: string, now: string) =>
  `(${t}.mail_claimed_at IS NULL OR ${t}.mail_claimed_at <= ${now}::timestamptz - INTERVAL '${ALERT_CLAIM_MINUTES} minutes')`;

/**
 * Boolean: the app is expected to have booking `b` of property `p` for active
 * installation `ai`: a delivery-relevant change since connecting, or a stay
 * that was upcoming when it connected (the backfill; a hotel that chose not
 * to send those has `not_sent` rows instead). Bookings that ended before the
 * connection, or were already completed then, were never sent and never will
 * be. $kinds is DELIVERY_EVENT_KINDS.
 */
export const EXPECTED_DELIVERY_SQL = (kinds: string) => `(
    (EXISTS (
      SELECT 1 FROM booking_events e
       WHERE e.booking_id = b.id AND e.kind = ANY (${kinds}::text[]) AND e.created_at > ai.connected_at
    ) AND ${STAY_FOR_APP_SQL})
    OR (
      -- The connect snapshot's own rule (upcomingBookings in installations.ts):
      -- a booking already completed then (checked out that day, or left early)
      -- was never in it.
      b.status::text IN ('confirmed', 'checked_in')
      AND b.check_out_date >= (ai.connected_at AT TIME ZONE p.timezone)::date
    )
  )`;

/**
 * Mark every overdue booking needs_attention. Returns the rows it moved there
 * (mail them with claimAlert). $1 now, $2 kinds.
 */
export async function flagUnconfirmedDeliveries(
  db: Queryable,
  now: Date,
): Promise<{ installationId: string; bookingId: string; propertyId: string; appKey: string; detail: string }[]> {
  const { rows } = await db.query(
    `WITH due AS (
       SELECT ai.id AS installation_id, b.id AS booking_id,
              'Not confirmed by ' || CASE ai.app_key WHEN 'siteminder' THEN 'SiteMinder' ELSE 'the channel manager' END
                || ' within ${DELIVERY_DEADLINE_MINUTES} minutes' AS detail
         FROM app_installations ai
         JOIN properties p ON p.id = ai.property_id
         JOIN bookings b   ON b.hotel_id = ai.property_id
         LEFT JOIN app_booking_delivery d ON d.installation_id = ai.id AND d.booking_id = b.id
         LEFT JOIN LATERAL (
           SELECT max(e.created_at) AS at FROM booking_events e
            WHERE e.booking_id = b.id AND e.kind = ANY ($2::text[])
         ) ev ON TRUE
        WHERE ai.status = 'active'
          AND (d.status IS NULL OR d.status IN ('pending', 'retrying'))
          AND ${EXPECTED_DELIVERY_SQL("$2")}
          AND GREATEST(ev.at, ai.connected_at) <= $1::timestamptz - INTERVAL '${DELIVERY_DEADLINE_MINUTES} minutes'
     )
     INSERT INTO app_booking_delivery AS d (installation_id, booking_id, status, detail, updated_at)
     SELECT installation_id, booking_id, 'needs_attention', detail, $1 FROM due
     ON CONFLICT (installation_id, booking_id) DO UPDATE
        SET status = 'needs_attention', detail = EXCLUDED.detail, updated_at = EXCLUDED.updated_at,
            mailed_at = NULL, mail_claimed_at = NULL, mail_failed_at = NULL
      WHERE d.status IN ('pending', 'retrying')
     RETURNING d.installation_id, d.booking_id, d.detail,
               (SELECT ai.property_id FROM app_installations ai WHERE ai.id = d.installation_id) AS property_id,
               (SELECT ai.app_key FROM app_installations ai WHERE ai.id = d.installation_id) AS app_key`,
    [now, DELIVERY_EVENT_KINDS],
  );
  return (rows as { installation_id: string; booking_id: string; detail: string; property_id: string; app_key: string }[]).map(
    (r) => ({ installationId: r.installation_id, bookingId: r.booking_id, propertyId: r.property_id, appKey: r.app_key, detail: r.detail }),
  );
}

/**
 * Claim one row's needs-attention mail: true for one caller at a time, false
 * when another holds the claim, it is mailed already or not in that state.
 * Settle it with markAlertMailed or releaseAlert, with the same `now`.
 */
export async function claimAlert(db: Queryable, i: { installationId: string; bookingId: string; now: Date }): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE app_booking_delivery d SET mail_claimed_at = $3
      WHERE d.installation_id = $1::uuid AND d.booking_id = $2::uuid
        AND d.status = 'needs_attention' AND d.mailed_at IS NULL AND ${UNCLAIMED_SQL("d", "$3")}
      RETURNING d.booking_id`,
    [i.installationId, i.bookingId, i.now],
  );
  return rows.length > 0;
}

/** The claimed mail went out. Nothing happens when the claim (taken at `now`) is no longer ours. */
export async function markAlertMailed(db: Queryable, i: { installationId: string; bookingId: string; now: Date }): Promise<void> {
  await db.query(
    `UPDATE app_booking_delivery SET mailed_at = $3, mail_claimed_at = NULL
      WHERE installation_id = $1::uuid AND booking_id = $2::uuid
        AND status = 'needs_attention' AND mail_claimed_at = $3`,
    [i.installationId, i.bookingId, i.now],
  );
}

/**
 * Release a claim whose mail could not be sent, so the next watchdog run tries
 * again. True the first time this row's mail failed (tell us then, not on
 * every retry).
 */
export async function releaseAlert(db: Queryable, i: { installationId: string; bookingId: string; now: Date }): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE app_booking_delivery d SET mail_claimed_at = NULL, mail_failed_at = COALESCE(d.mail_failed_at, $3)
       FROM (SELECT mail_failed_at FROM app_booking_delivery
              WHERE installation_id = $1::uuid AND booking_id = $2::uuid FOR UPDATE) before
      WHERE d.installation_id = $1::uuid AND d.booking_id = $2::uuid AND d.status = 'needs_attention'
        AND d.mail_claimed_at = $3
      RETURNING before.mail_failed_at IS NULL AS first`,
    [i.installationId, i.bookingId, i.now],
  );
  return (rows[0] as { first: boolean } | undefined)?.first ?? false;
}

/**
 * Needs_attention rows of active installations whose mail never went out
 * (older than a short grace, so a report being mailed right now is left to
 * its route), at most `limit`, oldest first. Not claimed: the caller claims
 * each with claimAlert right before mailing it, so a run cut short loses
 * nothing.
 */
export async function unmailedAlerts(
  db: Queryable,
  now: Date,
  limit: number,
): Promise<{ installationId: string; bookingId: string; propertyId: string; appKey: string; detail: string | null }[]> {
  const { rows } = await db.query(
    `SELECT d.installation_id, d.booking_id, d.detail, ai.property_id, ai.app_key
       FROM app_booking_delivery d
       JOIN app_installations ai ON ai.id = d.installation_id AND ai.status = 'active'
      WHERE d.status = 'needs_attention' AND d.mailed_at IS NULL AND ${UNCLAIMED_SQL("d", "$1")}
        AND d.updated_at <= $1::timestamptz - INTERVAL '${ROUTE_GRACE_MINUTES} minutes'
      ORDER BY d.updated_at
      LIMIT $2`,
    [now, limit],
  );
  return (rows as { installation_id: string; booking_id: string; detail: string | null; property_id: string; app_key: string }[]).map(
    (r) => ({ installationId: r.installation_id, bookingId: r.booking_id, propertyId: r.property_id, appKey: r.app_key, detail: r.detail }),
  );
}
