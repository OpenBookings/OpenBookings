/**
 * The nights a rate is open, as runs: the SQL behind "Bookable 23–27 Dec" on
 * the hotel page's featured card and "Guests see it from … to …" in the rooms
 * dashboard. Both read it through here, so the host is told the nights a
 * guest is shown.
 *
 * A night is open when no active closure of the rate (rate_plan_restrictions
 * with is_closed) and no active closure of its room (room_closures) covers
 * it: the closures the stay availability (availability.ts) refuses a stay on.
 * Stock, stay-length rules and closed-to-arrival are not counted: they change
 * with every booking and every stay asked, while this says when the host
 * sells the rate at all. On a hotel a connected app manages, our own closures
 * no longer count: a night is open when the app sent a price for it and did not
 * close it, as in availability.ts. The rate's booking window (book at least / at most N
 * days ahead) is applied afterwards, by openNightsWithin in
 * @openbookings/pricing, so the same runs serve any "today".
 *
 * One row per night over a bounded window, and two index lookups per night
 * (idx_rate_plan_restrictions_plan_dates, idx_room_closures_room_dates):
 * cheap for the one featured rate per room the hotel page asks about.
 */

/**
 * A scalar subquery: a JSON array of `[first, last]` night pairs (YYYY-MM-DD,
 * both included), in date order, for the `days` nights from `from`.
 *
 * `ratePlanId`, `roomId` and `from` are SQL expressions (a column such as
 * `rp.id`, or a placeholder such as `$1`), never values: they are pasted into
 * the text. `days` is a number and checked as one.
 */
export function openRunsSql(ratePlanId: string, roomId: string, from: string, days: number): string {
  if (!Number.isInteger(days) || days < 1) throw new RangeError(`days must be a positive integer, got ${days}`);
  return `(
    -- Asked once, not per night.
    WITH hotel AS MATERIALIZED (
      SELECT app.app_property_is_managed((SELECT own_room.property_id FROM rooms own_room WHERE own_room.id = ${roomId})) AS managed
    )
    SELECT COALESCE(json_agg(json_build_array(run.first_night::text, run.last_night::text) ORDER BY run.first_night), '[]'::json)
    FROM (
      SELECT min(o.d) AS first_night, max(o.d) AS last_night
      FROM (
        -- Consecutive open nights share d - row_number(): that is a run.
        SELECT n.d, n.d - (row_number() OVER (ORDER BY n.d))::int AS run_key
        FROM (
          SELECT g::date AS d
          FROM generate_series((${from})::date, (${from})::date + ${days - 1}, INTERVAL '1 day') AS g
        ) n
        CROSS JOIN hotel
        WHERE CASE WHEN hotel.managed THEN EXISTS (
          SELECT 1 FROM app_rates ar
          WHERE ar.rate_plan_id = ${ratePlanId} AND ar.date = n.d
        )
        AND NOT EXISTS (
          SELECT 1 FROM app_restrictions ars
          WHERE ars.rate_plan_id = ${ratePlanId} AND ars.date = n.d AND ars.is_closed
        )
        ELSE NOT EXISTS (
          SELECT 1 FROM rate_plan_restrictions x
          WHERE x.rate_plan_id = ${ratePlanId}
            AND x.is_active AND x.is_closed
            AND x.start_date <= n.d AND x.end_date >= n.d
        )
        AND NOT EXISTS (
          SELECT 1 FROM room_closures c
          WHERE c.room_id = ${roomId}
            AND c.is_active
            AND c.start_date <= n.d AND c.end_date >= n.d
        ) END
      ) o
      GROUP BY o.run_key
    ) run
  )`;
}
