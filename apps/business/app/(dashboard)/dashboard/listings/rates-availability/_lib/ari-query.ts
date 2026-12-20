import { CURRENT_PROPERTY_SQL, getPropertyScopedDb, type SessionLike } from "@openbookings/authz";
import {
  bookableUnits,
  hasStayLengthDiscount,
  nightTotal,
  resolveNightlyRates,
  todayInZone,
  type Modifier,
} from "@openbookings/pricing";
import { applyLowestRates, deriveStatus, resolveStatus } from "./derive";
import type { PricingRule } from "./rule-copy";
import type {
  AriGridData,
  AvailabilityCell,
  RateCell,
  RatePlanRow,
  RestrictionRule,
  RoomClosureRule,
  RoomTypeRow,
} from "./types";

/**
 * The ARI grid's read layer.
 *
 * Two queries, regardless of how many room types, rate plans, or dates are on
 * screen — one for availability (a room-type fact) and one for pricing (a
 * rate-plan fact). They are separate because they answer different questions
 * against different grains, not because of a round-trip budget: fusing them
 * would multiply every availability row by the rate-plan count for no gain.
 *
 * Both are bound to the current hotel through getPropertyScopedDb: `$1` is
 * the user, `$2` the hotel (CURRENT_PROPERTY_SQL), callers' own params start
 * at `$3`.
 */

// ─────────────────────────────────────────────
// Row shapes as they come back from Postgres
// ─────────────────────────────────────────────

/**
 * Money columns here are `bigint`, and node-postgres hands `int8` back as a
 * *string* — it cannot know the value fits in a JS number, so it refuses to
 * guess. Typing those fields `number` does not make them numbers; it only stops
 * the compiler from telling you they aren't. The damage is silent: `+` on a
 * string concatenates, so three €199 nights summed to "0199199199" and a
 * 3-night cell rendered €66,399,733 while the 1-night view looked perfect.
 *
 * So the row types say `string`, and every value crosses into the domain
 * through here. Prices are whole cents, well inside 2^53; the precision
 * bigint exists to protect is not in play at the scale of a nightly rate.
 *
 * The availability query needs none of this — its counts are `integer`, and its
 * one aggregate is already cast with `COUNT(*)::int`.
 */
function toNumber(value: string): number {
  return Number(value);
}

interface AvailabilityQueryRow {
  room_id: string;
  room_name: string;
  room_type: string | null;
  base_occupancy: number;
  total_units: number;
  /** rooms.is_active: published. Drafts are listed so they can be priced, but are not on sale. */
  on_sale: boolean;
  date: string;
  effective_total: number;
  booked: number;
  held: number;
  blocked: number;
  available_override: number | null;
  note: string | null;
  updated_by: string | null;
  updated_by_name: string | null;
  updated_at: string | null;
  closure_id: string | null;
  closure_start: string | null;
  closure_end: string | null;
  closure_note: string | null;
  closure_by: string | null;
  closure_by_name: string | null;
  closure_at: string | null;
}

/**
 * One room type on one night. The host's number (`available_override`) is the
 * night's total and never moves by itself; what goes down is what is left to
 * book: total - booked - held. The same two functions decide it for guests.
 */
export function buildAvailabilityCell(
  row: Pick<
    AvailabilityQueryRow,
    | "date"
    | "total_units"
    | "effective_total"
    | "booked"
    | "held"
    | "blocked"
    | "available_override"
    | "note"
    | "updated_by"
    | "updated_by_name"
    | "updated_at"
  >,
  closure: RoomClosureRule | null,
): AvailabilityCell {
  const override = row.available_override;
  const total = nightTotal({
    override,
    totalRooms: row.effective_total,
    totalUnits: row.total_units,
    blocked: row.blocked,
  });
  const left = bookableUnits({ total, booked: row.booked, held: row.held });
  return {
    date: row.date,
    totalUnits: row.effective_total,
    booked: row.booked,
    held: row.held,
    blocked: row.blocked,
    computed: Math.max(0, row.effective_total - row.booked - row.blocked),
    override,
    total,
    left,
    effective: left,
    source: override === null ? "computed" : "override",
    note: row.note,
    updatedBy: row.updated_by,
    updatedByName: row.updated_by_name,
    updatedAt: row.updated_at,
    closure,
  };
}

interface RateQueryRow {
  room_id: string;
  rate_plan_id: string;
  rate_plan_name: string;
  currency: string;
  /** bigint column, cents — see `toNumber`. */
  bar_cents: string;
  is_refundable: boolean;
  /** rate_plans.is_active, whether or not the room is published. */
  plan_active: boolean;
  includes_breakfast: boolean;
  includes_lunch: boolean;
  includes_dinner: boolean;
  plan_min_stay: number;
  plan_max_stay: number | null;
  base_occupancy: number;
  /** Room published and plan active: what guests can actually book. */
  on_sale: boolean;
  date: string;
  /** bigint column, cents — see `toNumber`. */
  base_price_cents: string;
  has_override: boolean;
  override_label: string | null;
  closure_id: string | null;
  closure_start: string | null;
  closure_end: string | null;
  closure_note: string | null;
  closure_by: string | null;
  closure_by_name: string | null;
  closure_at: string | null;
  restriction_id: string | null;
  restriction_start: string | null;
  restriction_end: string | null;
  restriction_min_stay: number | null;
  restriction_max_stay: number | null;
  restriction_cta: boolean | null;
  restriction_ctd: boolean | null;
  restriction_note: string | null;
  restriction_by: string | null;
  restriction_by_name: string | null;
  restriction_at: string | null;
}

/** Every rule on a plan, switched off ones too; only active ones are priced. */
type ModifierWithId = Modifier & { id: string; is_active: boolean };

interface ModifierQueryRow {
  rate_plan_id: string;
  modifiers: ModifierWithId[] | string;
}

interface PropertyRow {
  id: string;
  name: string;
  timezone: string;
}

// ─────────────────────────────────────────────
// Query 1 — availability across room types × dates
// ─────────────────────────────────────────────

/**
 * One row per room type per date. `room_inventory` is sparse — most dates have
 * no row — so the date spine is generated and left-joined, never assumed.
 *
 * `booked` counts reservations on bookings that actually hold stock. Pending
 * bookings deliberately do not: they have not been paid for and holding
 * inventory against them would show hosts a lower number than they can sell.
 */
export const AVAILABILITY_SQL = `
WITH dates AS (
  SELECT generate_series($3::date, $4::date, INTERVAL '1 day')::date AS d
),
-- Draft (unpublished) rooms are included: R&A is where a new room type gets
-- its prices, and it has to be priced before it can go on sale. Archived rooms
-- are gone for good. on_sale tells the grid which is which.
scope_rooms AS (
  SELECT r.id, r.name, r.room_type, r.base_occupancy, r.total_units, r.is_active AS on_sale
  FROM rooms r
  JOIN properties p ON p.id = r.property_id
  WHERE ${CURRENT_PROPERTY_SQL}
    AND r.archived_at IS NULL
),
booked AS (
  SELECT res.room_id, d.d AS date, COUNT(*)::int AS units
  FROM reservations res
  JOIN bookings b ON b.id = res.booking_id
  JOIN scope_rooms sr ON sr.id = res.room_id
  -- A guest who left early frees the nights after the last one they stayed.
  JOIN dates d ON d.d >= b.check_in_date
              AND d.d < LEAST(b.check_out_date, COALESCE(b.departed_early_on + 1, b.check_out_date))
  -- Rooms cancel one by one (0027): a cancelled room holds nothing.
  -- As text: see HOLDING_STATUSES in rooms/_lib/mutations.ts.
  WHERE b.status::text IN ('confirmed', 'checked_in', 'completed')
    AND res.cancelled_at IS NULL
  GROUP BY res.room_id, d.d
),
-- One unit per room of an open, unexpired booking intent, for each night it
-- covers. Mirrors the held CTE in packages/db/src/availability.ts.
held AS (
  SELECT bir.room_id, d.d AS date, COUNT(*)::int AS units
  FROM booking_intent_rooms bir
  JOIN booking_intents bi ON bi.id = bir.intent_id
  JOIN scope_rooms sr ON sr.id = bir.room_id
  JOIN dates d ON d.d >= bi.check_in_date AND d.d < bi.check_out_date
  WHERE bi.status = 'open'
    AND bi.hold_expires_at > now()
  GROUP BY bir.room_id, d.d
)
SELECT
  sr.id                                        AS room_id,
  sr.name                                      AS room_name,
  sr.room_type,
  sr.base_occupancy,
  sr.total_units,
  sr.on_sale,
  d.d::text                                    AS date,
  COALESCE(inv.total_rooms, sr.total_units)    AS effective_total,
  COALESCE(bk.units, 0)                        AS booked,
  COALESCE(h.units, 0)                         AS held,
  COALESCE(inv.blocked_rooms, 0)               AS blocked,
  inv.available_override,
  inv.note,
  inv.updated_by,
  u.name                                       AS updated_by_name,
  inv.updated_at,
  rc.id                                        AS closure_id,
  rc.start_date::text                          AS closure_start,
  rc.end_date::text                            AS closure_end,
  rc.note                                      AS closure_note,
  rc.created_by                                AS closure_by,
  cu.name                                      AS closure_by_name,
  rc.created_at                                AS closure_at
FROM scope_rooms sr
CROSS JOIN dates d
LEFT JOIN room_inventory inv ON inv.room_id = sr.id AND inv.date = d.d
LEFT JOIN booked bk          ON bk.room_id  = sr.id AND bk.date = d.d
LEFT JOIN held h             ON h.room_id   = sr.id AND h.date  = d.d
LEFT JOIN "user" u           ON u.id = inv.updated_by
-- The room-type closure, which cascades to every rate plan on the room. Read
-- here rather than in the rates query: it is a room-type fact, and fetching it
-- once per room-date beats fetching it again for each plan underneath.
LEFT JOIN LATERAL (
  SELECT id, start_date, end_date, note, created_by, created_at
  FROM room_closures
  WHERE room_id = sr.id
    AND start_date <= d.d
    AND end_date   >= d.d
    AND is_active
  ORDER BY priority DESC, created_at DESC, id DESC
  LIMIT 1
) rc ON TRUE
LEFT JOIN "user" cu          ON cu.id = rc.created_by
ORDER BY sr.name, d.d
`;

// ─────────────────────────────────────────────
// Query 2 — base prices and rules across rate plans × dates
// ─────────────────────────────────────────────

/**
 * One row per rate plan per date, carrying the base price and any rules that
 * cover the date. Modifiers are *not* joined here — they are per-plan, not
 * per-date, and joining them would repeat the same jsonb blob across every
 * column in the range. They come back in a separate small query and are
 * applied in TS.
 *
 * Closures and restrictions get their own LATERAL each rather than a single
 * "winning row". They are independent facts — a date can be both closed and
 * carry a min-stay — and collapsing them would throw away whichever lost.
 */
const RATES_SQL = `
WITH dates AS (
  SELECT generate_series($3::date, $4::date, INTERVAL '1 day')::date AS d
),
-- Inactive plans and draft rooms are included for the same reason as in
-- AVAILABILITY_SQL: a rate is priced here before it is switched on. Archived
-- ones are not.
scope_plans AS (
  SELECT
    rp.id, rp.name, rp.bar_cents, rp.currency, rp.is_refundable, rp.is_active,
    rp.includes_breakfast, rp.includes_lunch, rp.includes_dinner,
    rp.min_stay, rp.max_stay,
    (r.is_active AND rp.is_active) AS on_sale,
    r.id AS room_id, r.name AS room_name, r.base_occupancy
  FROM rate_plans rp
  JOIN rooms r      ON r.id = rp.room_id
  JOIN properties p ON p.id = r.property_id
  WHERE ${CURRENT_PROPERTY_SQL}
    AND r.archived_at IS NULL
    AND rp.archived_at IS NULL
)
SELECT
  sp.room_id,
  sp.id                            AS rate_plan_id,
  sp.name                          AS rate_plan_name,
  sp.currency,
  sp.bar_cents,
  sp.is_refundable,
  sp.is_active                     AS plan_active,
  sp.includes_breakfast,
  sp.includes_lunch,
  sp.includes_dinner,
  sp.min_stay                      AS plan_min_stay,
  sp.max_stay                      AS plan_max_stay,
  sp.base_occupancy,
  sp.on_sale,
  d.d::text                        AS date,
  COALESCE(o.price_per_night_cents, sp.bar_cents) AS base_price_cents,
  (o.price_per_night_cents IS NOT NULL)          AS has_override,
  o.label                          AS override_label,
  cl.id                            AS closure_id,
  cl.start_date::text              AS closure_start,
  cl.end_date::text                AS closure_end,
  cl.note                          AS closure_note,
  cl.created_by                    AS closure_by,
  cu.name                          AS closure_by_name,
  cl.created_at                    AS closure_at,
  rs.id                            AS restriction_id,
  rs.start_date::text              AS restriction_start,
  rs.end_date::text                AS restriction_end,
  rs.min_stay                      AS restriction_min_stay,
  rs.max_stay                      AS restriction_max_stay,
  rs.closed_to_arrival             AS restriction_cta,
  rs.closed_to_departure           AS restriction_ctd,
  rs.note                          AS restriction_note,
  rs.created_by                    AS restriction_by,
  ru.name                          AS restriction_by_name,
  rs.created_at                    AS restriction_at
FROM scope_plans sp
CROSS JOIN dates d
LEFT JOIN LATERAL (
  SELECT price_per_night_cents, label
  FROM rate_overrides
  WHERE rate_plan_id = sp.id
    AND start_date <= d.d
    AND end_date   >= d.d
    AND is_active
  ORDER BY priority DESC, created_at DESC, id DESC
  LIMIT 1
) o ON TRUE
LEFT JOIN LATERAL (
  SELECT id, start_date, end_date, note, created_by, created_at
  FROM rate_plan_restrictions
  WHERE rate_plan_id = sp.id
    AND start_date <= d.d
    AND end_date   >= d.d
    AND is_active
    AND is_closed
  ORDER BY priority DESC, created_at DESC, id DESC
  LIMIT 1
) cl ON TRUE
LEFT JOIN LATERAL (
  SELECT id, start_date, end_date, min_stay, max_stay,
         closed_to_arrival, closed_to_departure, note, created_by, created_at
  FROM rate_plan_restrictions
  WHERE rate_plan_id = sp.id
    AND start_date <= d.d
    AND end_date   >= d.d
    AND is_active
    AND NOT is_closed
  ORDER BY priority DESC, created_at DESC, id DESC
  LIMIT 1
) rs ON TRUE
LEFT JOIN "user" cu ON cu.id = cl.created_by
LEFT JOIN "user" ru ON ru.id = rs.created_by
ORDER BY sp.room_name, sp.name, d.d
`;

/** Every rule on each plan, switched off ones too (the editor lists them); pricing keeps the active ones. */
export const MODIFIERS_SQL = `
SELECT
  m.rate_plan_id,
  jsonb_agg(
    jsonb_build_object(
      'id',                m.id,
      'is_active',         m.is_active,
      'type',              m.type,
      'adjustment_type',   m.adjustment_type,
      'adjustment_value',  m.adjustment_value,
      'trigger_condition', m.trigger_condition,
      'sort_order',        m.sort_order
    )
    ORDER BY m.sort_order
  ) AS modifiers
FROM rate_modifiers m
JOIN rate_plans rp ON rp.id = m.rate_plan_id
JOIN rooms r       ON r.id = rp.room_id
JOIN properties p  ON p.id = r.property_id
WHERE ${CURRENT_PROPERTY_SQL}
GROUP BY m.rate_plan_id
`;

/**
 * A fingerprint of every host-set rule the rendered window depends on.
 *
 * Staged edits are published against the grid the host was looking at. If
 * somebody else moved a price or reopened a date in the meantime, publishing
 * blind would overwrite their work with decisions made about a screen that is
 * no longer true — and on an inventory screen that means rooms sold at last
 * week's rate, or closed dates quietly reopened.
 *
 * Digesting the mutable fields rather than a max timestamp is deliberate:
 * `is_active` soft deletes touch no timestamp, so a "latest change" clock
 * cannot see a reopened date at all.
 *
 * Scoped to the window, not the property: an edit to next winter has no
 * bearing on a host publishing this week, and invalidating them against each
 * other only teaches people to ignore the warning.
 */
export const VERSION_SQL = `
WITH scope_rooms AS (
  SELECT r.id
  FROM rooms r
  JOIN properties p ON p.id = r.property_id
  WHERE ${CURRENT_PROPERTY_SQL} AND r.archived_at IS NULL
),
signatures AS (
  SELECT 'o' || ro.id::text || ro.price_per_night_cents::text || ro.is_active::text
           || ro.start_date::text || ro.end_date::text || ro.priority::text AS sig
  FROM rate_overrides ro
  JOIN rate_plans rp ON rp.id = ro.rate_plan_id
  JOIN scope_rooms sr ON sr.id = rp.room_id
  WHERE ro.start_date <= $4::date AND ro.end_date >= $3::date

  UNION ALL
  SELECT 'r' || rs.id::text || rs.is_active::text || rs.is_closed::text
           || COALESCE(rs.min_stay::text, '-') || COALESCE(rs.max_stay::text, '-')
           || rs.closed_to_arrival::text || rs.closed_to_departure::text
           || rs.start_date::text || rs.end_date::text || rs.priority::text AS sig
  FROM rate_plan_restrictions rs
  JOIN rate_plans rp ON rp.id = rs.rate_plan_id
  JOIN scope_rooms sr ON sr.id = rp.room_id
  WHERE rs.start_date <= $4::date AND rs.end_date >= $3::date

  UNION ALL
  SELECT 'c' || rc.id::text || rc.is_active::text
           || rc.start_date::text || rc.end_date::text || rc.priority::text AS sig
  FROM room_closures rc
  JOIN scope_rooms sr ON sr.id = rc.room_id
  WHERE rc.start_date <= $4::date AND rc.end_date >= $3::date

  UNION ALL
  SELECT 'i' || inv.id::text || COALESCE(inv.total_rooms::text, '-')
           || inv.blocked_rooms::text || COALESCE(inv.available_override::text, '-') AS sig
  FROM room_inventory inv
  JOIN scope_rooms sr ON sr.id = inv.room_id
  WHERE inv.date BETWEEN $3::date AND $4::date
)
SELECT COALESCE(md5(string_agg(sig, '|' ORDER BY sig)), 'empty') AS version
FROM signatures
`;

// ─────────────────────────────────────────────
// Assembly
// ─────────────────────────────────────────────

export interface AriRange {
  /** Inclusive ISO date. */
  start: string;
  /** Inclusive ISO date. */
  end: string;
}

export function toIsoDate(date: Date): string {
  return date.toISOString().split("T")[0];
}

/** Inclusive list of ISO dates, used as the grid's column spine. */
export function enumerateDates(range: AriRange): string[] {
  const dates: string[] = [];
  const cursor = new Date(`${range.start}T00:00:00Z`);
  const end = new Date(`${range.end}T00:00:00Z`);
  while (cursor <= end) {
    dates.push(toIsoDate(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

export function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return toIsoDate(date);
}

function parseModifiers(value: ModifierWithId[] | string): ModifierWithId[] {
  return typeof value === "string" ? (JSON.parse(value) as ModifierWithId[]) : value;
}

function toPricingRule(m: ModifierWithId): PricingRule {
  return {
    id: m.id,
    type: m.type,
    adjustmentType: m.adjustment_type,
    adjustmentValue: Number(m.adjustment_value),
    triggerCondition: m.trigger_condition,
    active: m.is_active,
  };
}

function ruleFrom(
  id: string | null,
  start: string | null,
  end: string | null,
  fields: Partial<RestrictionRule>,
): RestrictionRule | null {
  if (!id || !start || !end) return null;
  return {
    id,
    startDate: start,
    endDate: end,
    isClosed: false,
    minStay: null,
    maxStay: null,
    closedToArrival: false,
    closedToDeparture: false,
    note: null,
    createdBy: null,
    createdByName: null,
    createdAt: start,
    ...fields,
  };
}

export interface AriQueryOptions {
  /** Nights each cell is priced over. Default 1 — the extranet convention. */
  stayLength?: number;
  today?: string;
}

/**
 * The grid's data plus the property's own today. The host's "today" is the
 * hotel's date, not the server's (UTC) or the browser's: a host in Lisbon
 * at 00:30 and a server in Frankfurt disagree, and the highlight, the Today
 * button and the default week must all agree with the hotel.
 */
export type AriGridDataWithToday = AriGridData & { today: string };

/**
 * Today at the current property, for the page's default start date. Null
 * when the host has no current property in scope.
 */
export async function propertyToday(session: SessionLike, propertyId: string): Promise<string | null> {
  const host = getPropertyScopedDb(session, propertyId);
  const row = await host.queryOne<Pick<PropertyRow, "timezone">>(
    `SELECT p.timezone FROM properties p WHERE ${CURRENT_PROPERTY_SQL}`,
  );
  return row ? todayInZone(row.timezone) : null;
}

export async function loadAriGrid(
  session: SessionLike,
  propertyId: string,
  range: AriRange,
  options: AriQueryOptions = {},
): Promise<AriGridDataWithToday | null> {
  const host = getPropertyScopedDb(session, propertyId);
  const stayLength = Math.max(1, Math.floor(options.stayLength ?? 1));

  const property = await host.queryOne<PropertyRow>(
    `SELECT p.id, p.name, p.timezone FROM properties p WHERE ${CURRENT_PROPERTY_SQL}`,
  );
  if (!property) return null;
  // Lead-time rules (early bird, last minute) count from the property's date.
  const today = options.today ?? todayInZone(property.timezone);

  // A multi-night probe on the last visible date needs base prices past the
  // end of the window. Fetch the overhang and price against it, then render
  // only the visible columns — otherwise the tail dates would be quoted on a
  // truncated stay and read as artificially cheap.
  const priceRangeEnd = addDays(range.end, stayLength - 1);

  const params = [range.start, range.end];
  const priceParams = [range.start, priceRangeEnd];
  const [availabilityRows, rateRows, modifierRows, versionRow] = await Promise.all([
    host.query<AvailabilityQueryRow>(AVAILABILITY_SQL, params),
    host.query<RateQueryRow>(RATES_SQL, priceParams),
    host.query<ModifierQueryRow>(MODIFIERS_SQL),
    // Fetched with the grid, not after it: a version read later could see a
    // write that landed between the two, and stamp stale data as current.
    host.queryOne<{ version: string }>(VERSION_SQL, params),
  ]);

  const dates = enumerateDates(range);
  const dateIndex = new Map(dates.map((d, i) => [d, i]));
  const rulesByPlan = new Map<string, ModifierWithId[]>(
    modifierRows.map((row) => [row.rate_plan_id, parseModifiers(row.modifiers)]),
  );
  const modifiersByPlan = new Map<string, Modifier[]>(
    [...rulesByPlan].map(([planId, rules]) => [planId, rules.filter((rule) => rule.is_active)]),
  );

  // ── Availability, keyed for the price pass to read back ──
  const rooms = new Map<string, RoomTypeRow>();
  const availabilityByRoomDate = new Map<string, number>();
  const closureByRoomDate = new Map<string, RoomClosureRule>();

  for (const row of availabilityRows) {
    let room = rooms.get(row.room_id);
    if (!room) {
      room = {
        id: row.room_id,
        name: row.room_name,
        roomType: row.room_type,
        baseOccupancy: row.base_occupancy,
        totalUnits: row.total_units,
        onSale: row.on_sale,
        availability: [],
        ratePlans: [],
        lowestRatesCents: dates.map(() => null),
      };
      rooms.set(row.room_id, room);
    }

    const closure: RoomClosureRule | null =
      row.closure_id && row.closure_start && row.closure_end
        ? {
            id: row.closure_id,
            startDate: row.closure_start,
            endDate: row.closure_end,
            note: row.closure_note,
            createdBy: row.closure_by,
            createdByName: row.closure_by_name,
            createdAt: row.closure_at ?? row.closure_start,
          }
        : null;

    const cell = buildAvailabilityCell(row, closure);
    room.availability.push(cell);
    availabilityByRoomDate.set(`${row.room_id}|${row.date}`, cell.left);
    if (closure) closureByRoomDate.set(`${row.room_id}|${row.date}`, closure);
  }

  // ── Prices: group rows into plans, then resolve each plan's nights in one pass ──
  interface PlanAccumulator {
    row: RateQueryRow;
    dateRows: RateQueryRow[];
  }
  const plansByRoom = new Map<string, Map<string, PlanAccumulator>>();

  for (const row of rateRows) {
    let plans = plansByRoom.get(row.room_id);
    if (!plans) {
      plans = new Map();
      plansByRoom.set(row.room_id, plans);
    }
    const existing = plans.get(row.rate_plan_id);
    if (existing) {
      existing.dateRows.push(row);
    } else {
      plans.set(row.rate_plan_id, { row, dateRows: [row] });
    }
  }

  for (const [roomId, plans] of plansByRoom) {
    const room = rooms.get(roomId);
    if (!room) continue;

    for (const { row: head, dateRows } of plans.values()) {
      const modifiers = modifiersByPlan.get(head.rate_plan_id) ?? [];

      const planHasStayDiscount = hasStayLengthDiscount(modifiers);

      // Same resolver the guest-facing search uses, so the host sees the
      // number a guest arriving that day would actually be quoted. `dateRows`
      // includes the overhang; `visibleRows` is what gets columns.
      const resolved = resolveNightlyRates(
        dateRows.map((r) => ({
          date: r.date,
          base_price_cents: toNumber(r.base_price_cents),
          has_override: r.has_override,
        })),
        modifiers,
        { baseOccupancy: head.base_occupancy, stayLength, today },
      );
      const resolvedByDate = new Map(resolved.map((r) => [r.date, r]));

      const visibleRows = dateRows.filter((r) => dateIndex.has(r.date));

      const cells: RateCell[] = visibleRows.map((r) => {
        const priced = resolvedByDate.get(r.date)!;
        const closure = ruleFrom(r.closure_id, r.closure_start, r.closure_end, {
          isClosed: true,
          note: r.closure_note,
          createdBy: r.closure_by,
          createdByName: r.closure_by_name,
          createdAt: r.closure_at ?? r.closure_start!,
        });
        const restriction = ruleFrom(
          r.restriction_id,
          r.restriction_start,
          r.restriction_end,
          {
            minStay: r.restriction_min_stay,
            maxStay: r.restriction_max_stay,
            closedToArrival: r.restriction_cta ?? false,
            closedToDeparture: r.restriction_ctd ?? false,
            note: r.restriction_note,
            createdBy: r.restriction_by,
            createdByName: r.restriction_by_name,
            createdAt: r.restriction_at ?? r.restriction_start!,
          },
        );

        const available =
          availabilityByRoomDate.get(`${roomId}|${r.date}`) ?? 0;
        const effectiveMinStay = restriction?.minStay ?? r.plan_min_stay;
        const status = resolveStatus({
          available,
          roomClosure: closureByRoomDate.get(`${roomId}|${r.date}`) ?? null,
          closure,
          restriction,
          effectiveMinStay,
          planMinStay: r.plan_min_stay,
        });

        return {
          date: r.date,
          state: status.state,
          // Null is "nothing sellable here", which is what the collapsed-row
          // summary and the lowest-rate pass need. The resolved figure is kept
          // separately: a closed date still has a rate underneath it, and the
          // cell shows it struck through rather than pretending it is gone.
          priceCents: status.bookable ? priced.price_cents : null,
          indicativePriceCents: priced.price_cents,
          basePriceCents: toNumber(r.base_price_cents),
          hasOverride: r.has_override,
          overrideLabel: r.override_label,
          appliedModifiers: priced.applied_modifiers,
          stayDiscountPending:
            planHasStayDiscount &&
            !priced.applied_modifiers.includes("length_of_stay"),
          minStay: effectiveMinStay,
          maxStay: restriction?.maxStay ?? r.plan_max_stay,
          closedToArrival: restriction?.closedToArrival ?? false,
          closedToDeparture: restriction?.closedToDeparture ?? false,
          rule: closure ?? restriction,
          available,
          primary: status.primary,
          reasons: status.reasons,
          bookable: status.bookable,
          trace: priced.trace,
        };
      });

      const plan: RatePlanRow = {
        id: head.rate_plan_id,
        name: head.rate_plan_name,
        currency: head.currency,
        barCents: toNumber(head.bar_cents),
        onSale: head.on_sale,
        isActive: head.plan_active,
        isRefundable: head.is_refundable,
        meals: {
          breakfast: head.includes_breakfast,
          lunch: head.includes_lunch,
          dinner: head.includes_dinner,
        },
        minStay: head.plan_min_stay,
        maxStay: head.plan_max_stay,
        modifiers,
        rules: (rulesByPlan.get(head.rate_plan_id) ?? []).map(toPricingRule),
        hasStayDiscount: planHasStayDiscount,
        cells,
        status: deriveStatus(cells),
      };
      room.ratePlans.push(plan);
    }
  }

  applyLowestRates(rooms.values(), dateIndex);

  const roomList = [...rooms.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const currency =
    roomList.find((r) => r.ratePlans.length > 0)?.ratePlans[0]?.currency ??
    "EUR";

  return {
    propertyId: property.id,
    propertyName: property.name,
    currency,
    dates,
    rooms: roomList,
    stayLength,
    version: versionRow?.version ?? "empty",
    today,
  };
}
