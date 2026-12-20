import { CURRENT_PROPERTY_SQL, getPropertyScopedDb, type SessionLike } from "@openbookings/authz";
import { MANAGED_NIGHT_PRICE_SQL, MANAGED_PROPERTY_SQL } from "@openbookings/db/apps";
import { resolveNightlyRates, todayInZone, type Modifier } from "@openbookings/pricing";
import { addDays, enumerateDates, MODIFIERS_SQL } from "./ari-query";
import { summariseNonRefundableNights, type NonRefundableNightsSummary, type PlanNights } from "./non-refundable-nights";

/**
 * The Overview's notice: Non-refundable rates of the current hotel that cost
 * as much as or more than their comparable refundable rate on some night in
 * the coming year. Prices are what the R&A grid shows for a one-night stay.
 *
 * Kept cheaper than the grid's own query, because it runs on every Overview
 * visit over a whole year: only published rooms that sell both kinds of rate
 * are read, only switched-on, priced plans, and only what decides a price
 * (the base rate, a date's own price, pricing rules) and whether the plan or
 * the room is closed that night. Availability and stay rules are left out:
 * they don't change which price is higher.
 *
 * On a hotel a connected app manages, the prices and closed nights are the
 * app's, as the grid shows them: our own prices and rules are not what guests pay.
 */

export const NON_REFUNDABLE_LOOKAHEAD_DAYS = 365;

interface NightRow {
  room_id: string;
  room_name: string;
  base_occupancy: number;
  /** The room's lowest price, or null. Not used when `managed`. */
  min_price_cents: number | null;
  rate_plan_id: string;
  rate_plan_name: string;
  is_refundable: boolean;
  includes_breakfast: boolean;
  includes_lunch: boolean;
  includes_dinner: boolean;
  date: string;
  /** bigint: node-postgres returns it as a string. Null on a managed night without an app price (then `closed`). */
  base_price_cents: string | null;
  has_override: boolean;
  closed: boolean;
  /** A connected app prices the plan: pricing rules are off. */
  managed: boolean;
}

export const NIGHTS_SQL = `
WITH dates AS (
  SELECT generate_series($3::date, $4::date, INTERVAL '1 day')::date AS d
),
plans AS (
  SELECT rp.id, rp.name, rp.bar_cents, rp.is_refundable,
         rp.includes_breakfast, rp.includes_lunch, rp.includes_dinner,
         r.id AS room_id, r.name AS room_name, r.base_occupancy, r.min_price_cents,
         ${MANAGED_PROPERTY_SQL} AS managed
  FROM rate_plans rp
  JOIN rooms r      ON r.id = rp.room_id
  JOIN properties p ON p.id = r.property_id
  WHERE ${CURRENT_PROPERTY_SQL}
    AND r.is_active AND r.archived_at IS NULL
    AND rp.is_active AND rp.archived_at IS NULL AND rp.bar_cents > 0
),
-- Only rooms that sell both: anywhere else there is nothing to compare.
both_kinds AS (
  SELECT room_id FROM plans
  GROUP BY room_id
  HAVING bool_or(is_refundable) AND bool_or(NOT is_refundable)
)
SELECT
  pl.room_id, pl.room_name, pl.base_occupancy, pl.min_price_cents::int AS min_price_cents,
  pl.id AS rate_plan_id, pl.name AS rate_plan_name, pl.is_refundable,
  pl.includes_breakfast, pl.includes_lunch, pl.includes_dinner,
  d.d::text AS date,
  pl.managed,
  price.base_price_cents,
  price.has_override,
  CASE WHEN pl.managed THEN
    NOT price.priced
    OR EXISTS (SELECT 1 FROM app_restrictions ars
               WHERE ars.rate_plan_id = pl.id AND ars.date = d.d AND ars.is_closed)
  ELSE
    EXISTS (SELECT 1 FROM rate_plan_restrictions rs
            WHERE rs.rate_plan_id = pl.id AND rs.is_active AND rs.is_closed
              AND rs.start_date <= d.d AND rs.end_date >= d.d)
    OR EXISTS (SELECT 1 FROM room_closures rc
               WHERE rc.room_id = pl.room_id AND rc.is_active
                 AND rc.start_date <= d.d AND rc.end_date >= d.d)
  END AS closed
FROM plans pl
JOIN both_kinds b ON b.room_id = pl.room_id
CROSS JOIN dates d
CROSS JOIN LATERAL (
  SELECT pl.id AS rate_plan_id, pl.bar_cents, pl.managed, d.d AS date
) plan_night
CROSS JOIN LATERAL (${MANAGED_NIGHT_PRICE_SQL}) price
ORDER BY pl.room_name, pl.name, d.d
`;

type ModifierRow = { rate_plan_id: string; modifiers: (Modifier & { is_active: boolean })[] | string };

/**
 * Empty when nothing needs a look, or the hotel can't be read. `db` and
 * `today` are for the DB-backed test, which runs inside its own transaction
 * on a fixed date; callers leave them out.
 */
export async function loadNonRefundableNights(
  session: SessionLike,
  propertyId: string,
  timezone: string,
  options: { db?: Pick<ReturnType<typeof getPropertyScopedDb>, "query">; today?: string } = {},
): Promise<NonRefundableNightsSummary[]> {
  const host = options.db ?? getPropertyScopedDb(session, propertyId);
  const today = options.today ?? todayInZone(timezone);
  const dates = enumerateDates({ start: today, end: addDays(today, NON_REFUNDABLE_LOOKAHEAD_DAYS - 1) });
  const [rows, modifierRows] = await Promise.all([
    host.query<NightRow>(NIGHTS_SQL, [dates[0], dates[dates.length - 1]]),
    host.query<ModifierRow>(MODIFIERS_SQL),
  ]);
  if (rows.length === 0) return [];

  const modifiersByPlan = new Map<string, Modifier[]>(
    modifierRows.map((row) => {
      const all = typeof row.modifiers === "string" ? JSON.parse(row.modifiers) : row.modifiers;
      return [row.rate_plan_id, (all as (Modifier & { is_active: boolean })[]).filter((m) => m.is_active)];
    }),
  );

  const byRoom = new Map<string, { name: string; baseOccupancy: number; plans: Map<string, NightRow[]> }>();
  for (const row of rows) {
    let room = byRoom.get(row.room_id);
    if (!room) {
      room = { name: row.room_name, baseOccupancy: row.base_occupancy, plans: new Map() };
      byRoom.set(row.room_id, room);
    }
    const plan = room.plans.get(row.rate_plan_id);
    if (plan) plan.push(row);
    else room.plans.set(row.rate_plan_id, [row]);
  }

  const summaries: NonRefundableNightsSummary[] = [];
  for (const [roomId, room] of byRoom) {
    const plans: PlanNights[] = [...room.plans.values()].map((nights) => {
      const head = nights[0];
      const priceable = nights.filter((n) => n.base_price_cents !== null);
      // The resolver the grid and guest search use, for a one-night stay.
      const priced = resolveNightlyRates(
        priceable.map((n) => ({ date: n.date, base_price_cents: Number(n.base_price_cents), has_override: n.has_override })),
        head.managed ? [] : (modifiersByPlan.get(head.rate_plan_id) ?? []),
        { baseOccupancy: room.baseOccupancy, stayLength: 1, today, minPriceCents: head.managed ? null : head.min_price_cents },
      );
      const priceByDate = new Map(priced.map((p) => [p.date, p.price_cents]));
      const closed = new Set(nights.filter((n) => n.closed).map((n) => n.date));
      return {
        id: head.rate_plan_id,
        name: head.rate_plan_name,
        isActive: true,
        isRefundable: head.is_refundable,
        meals: { breakfast: head.includes_breakfast, lunch: head.includes_lunch, dinner: head.includes_dinner },
        nights: dates.map((date) => (closed.has(date) ? null : (priceByDate.get(date) ?? null))),
      };
    });
    summaries.push(...summariseNonRefundableNights({ id: roomId, name: room.name }, plans, dates));
  }
  return summaries;
}
