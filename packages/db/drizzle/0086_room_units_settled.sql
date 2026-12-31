-- 0086_room_units_settled — how many of our bookings a connected app has
-- already counted, per room and night: counts only, no guest data.
--
-- A guest (ob_web) cannot read app_booking_delivery or other guests' bookings:
-- row-level security hides the rows without an error, so availability would
-- count nothing. app.room_units_taken (0049) covers what is booked and held;
-- this does the same for the bookings an app has settled. The rule is explained
-- at SETTLED_BOOKED_SQL in packages/db/src/apps/managed-sql.ts.
--
-- Apply before deploying the code that calls it. Until then every availability
-- query fails.
--
-- Idempotent: safe to replay (see packages/db/src/testing/pending-migrations.ts).

SET lock_timeout = '5s';

-- STRICT: no managed rooms (NULL) means no rows, without running the query.
-- Nights are [p_from, p_to), as in app.room_units_taken.
CREATE OR REPLACE FUNCTION app.room_units_settled(
  p_room_ids uuid[], p_from date, p_to date, p_now timestamptz
) RETURNS TABLE (settled_room_id uuid, night date, units int)
LANGUAGE sql STABLE STRICT SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT res.room_id, n.d, COUNT(*)::int
  FROM reservations res
  JOIN bookings b              ON b.id = res.booking_id
  JOIN rooms r                 ON r.id = res.room_id
  JOIN (SELECT generate_series(p_from, p_to - 1, INTERVAL '1 day')::date AS d) n
                               ON n.d >= b.check_in_date
                              AND n.d < LEAST(b.check_out_date, COALESCE(b.departed_early_on + 1, b.check_out_date))
  JOIN app_installations ai    ON ai.property_id = r.property_id AND ai.status = 'active'
  JOIN app_booking_delivery dl ON dl.installation_id = ai.id AND dl.booking_id = b.id
  LEFT JOIN app_inventory inv  ON inv.room_id = res.room_id AND inv.date = n.d
  WHERE res.room_id = ANY (p_room_ids)
    AND b.status::text IN ('confirmed', 'checked_in', 'completed')
    AND res.cancelled_at IS NULL
    AND (
      dl.status = 'not_sent'
      OR (
        dl.status = 'delivered'
        AND dl.acknowledged_at IS NOT NULL
        AND (
          inv.received_at >= dl.acknowledged_at + INTERVAL '3 minutes'
          OR p_now >= dl.acknowledged_at + INTERVAL '30 minutes'
        )
      )
    )
  GROUP BY res.room_id, n.d
$$;

REVOKE ALL ON FUNCTION app.room_units_settled(uuid[], date, date, timestamptz) FROM PUBLIC;

DO $$
DECLARE r text;
BEGIN
  -- The same roles as app.app_property_is_managed (0079).
  FOREACH r IN ARRAY ARRAY['ob_app', 'ob_system', 'ob_admin_read', 'ob_admin_write'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION app.room_units_settled(uuid[], date, date, timestamptz) TO %I', r);
    END IF;
  END LOOP;
END
$$;
