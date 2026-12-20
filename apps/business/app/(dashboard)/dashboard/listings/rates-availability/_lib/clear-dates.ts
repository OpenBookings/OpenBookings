import type { Queryable } from "@openbookings/db";

/** What a host can set over a range of dates, each stored as one row per range. */
export type DatedRule = "price" | "closure" | "stayRule" | "roomClosure";

const RULES: Record<DatedRule, { table: string; target: string; only: string; columns: string }> = {
  price: {
    table: "rate_overrides",
    target: "rate_plan_id",
    only: "",
    columns: "label, price_per_night_cents, priority, created_by, created_at",
  },
  closure: {
    table: "rate_plan_restrictions",
    target: "rate_plan_id",
    only: "AND is_closed",
    columns: "is_closed, min_stay, max_stay, closed_to_arrival, closed_to_departure, note, priority, created_by, created_at",
  },
  stayRule: {
    table: "rate_plan_restrictions",
    target: "rate_plan_id",
    only: "AND NOT is_closed",
    columns: "is_closed, min_stay, max_stay, closed_to_arrival, closed_to_departure, note, priority, created_by, created_at",
  },
  roomClosure: {
    table: "room_closures",
    target: "room_id",
    only: "",
    columns: "note, priority, created_by, created_at",
  },
};

function clearDatesSql(rule: DatedRule): string {
  const { table, target, only, columns } = RULES[rule];
  return `
WITH cleared AS (
  UPDATE ${table}
     SET is_active = FALSE
   WHERE ${target} = $1 AND is_active ${only}
     AND start_date <= $3::date AND end_date >= $2::date
  RETURNING id, ${target}, start_date, end_date, ${columns}
),
kept AS (
  INSERT INTO ${table} (${target}, start_date, end_date, ${columns})
  SELECT ${target}, start_date, $2::date - 1, ${columns} FROM cleared WHERE start_date < $2::date
  UNION ALL
  SELECT ${target}, $3::date + 1, end_date, ${columns} FROM cleared WHERE end_date > $3::date
)
SELECT id FROM cleared`;
}

/**
 * Take the dates from `start` to `end` out of every active range of this rule
 * on one rate plan (or room type). A range reaching past them keeps its other
 * dates: those go on as rows of their own, with the same value, note, author
 * and time, so changing one night never changes the nights around it. The old
 * row stays, switched off, as the record of what was set.
 *
 * Call it in a transaction: the rate plan (or room type) is locked first, so
 * two hosts changing dates in one range take turns, and the second sees the
 * rows the first split it into. Returns how many ranges it touched. No
 * authorisation here: the caller checks the target first.
 */
export async function clearDates(
  db: Queryable,
  rule: DatedRule,
  targetId: string,
  start: string,
  end: string,
): Promise<number> {
  const parent = RULES[rule].target === "room_id" ? "rooms" : "rate_plans";
  // NO KEY: rows that only point at it (a booking's rooms) don't have to wait.
  await db.query(`SELECT 1 FROM ${parent} WHERE id = $1 FOR NO KEY UPDATE`, [targetId]);
  const { rows } = await db.query(clearDatesSql(rule), [targetId, start, end]);
  return rows.length;
}
