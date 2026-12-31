/**
 * SQL shared by the two availability readers — `STAY_AVAILABILITY_SQL`
 * (packages/db/src/availability.ts: search, quote, intents, confirmation) and
 * the host rates grid's `AVAILABILITY_SQL` (apps/business/.../ari-query.ts) —
 * so both decide alike what a property a connected app manages has to sell
 * (spec §3).
 *
 * Plain strings, spliced into those queries. They rely on these names being in
 * scope where they are spliced:
 *
 *   r            a rooms row (MANAGED_PROPERTY_SQL)
 *   scope_rooms  CTE: id, managed (SETTLED_BOOKED_SQL)
 *   nights       CTE: d date, one row per night counted, no gaps (SETTLED_BOOKED_SQL)
 *   clock        CTE: now timestamptz, one row (SETTLED_BOOKED_SQL)
 *
 * `clock` is how "now" gets in: the stay query binds its `now` parameter, so
 * tests decide what time it is; it is never SQL now() there.
 */

/**
 * Boolean: the room's property has an active app installation. Through 0079's
 * SECURITY DEFINER `app.app_property_is_managed`, so it holds under row-level
 * security too: a guest (ob_web) cannot read app_installations, and a plain
 * EXISTS would fail open to the hotel's own stock and prices.
 */
export const MANAGED_PROPERTY_SQL = `app.app_property_is_managed(r.property_id)`;

/**
 * CTE body: (room_id, date, units), read through 0086's SECURITY DEFINER
 * `app.room_units_settled`, which holds the rule: a guest's own connection
 * cannot see other guests' bookings. Per room and night, our reservations the
 * app has already counted in the units left it sent, so they must not be taken
 * off that number again.
 *
 * Only managed rooms, and only reservations that hold stock (the same rule as
 * the `booked` CTE both queries keep beside it: holding status, room not
 * cancelled, nights after an early departure freed). A reservation night is
 * settled when its booking's delivery row for the property's active
 * installation
 *   - is `not_sent` (the hotel already had it when it connected), or
 *   - is `delivered` and was acknowledged by the app, and either a limit for
 *     that room and night arrived at least 3 minutes after the
 *     acknowledgement (the app's rounds can carry a number computed before it
 *     saw ours), or 30 minutes have passed since it (silence means the number
 *     already included ours).
 * A booking with no delivery row yet is unsettled, and so is one whose row is
 * pending, retrying or needs attention even with an older acknowledgement: it
 * changed since (reopened, rooms uncancelled), the app has not counted the
 * change, and selling one room fewer beats selling one the hotel does not hold.
 */
export const SETTLED_BOOKED_SQL = `
  SELECT s.settled_room_id AS room_id, s.night AS date, s.units
  FROM app.room_units_settled(
    (SELECT array_agg(id) FROM scope_rooms WHERE managed),
    (SELECT min(d) FROM nights),
    (SELECT max(d) + 1 FROM nights),
    (SELECT now FROM clock)
  ) s
`;
