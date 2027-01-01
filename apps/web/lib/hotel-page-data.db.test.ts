/**
 * The hotel page's one statement (buildPropertyPageQuery) against Postgres,
 * for what 0074 added to it: each room's featured rate, only while it is on
 * sale, with its open-night runs, and each rate's description for the
 * featured card, and for the order of the rooms. Every test runs in a transaction that is rolled back.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import {
  applyPendingMigrations,
  connectionString,
  describeWithDb,
  querySql,
  seedProperty,
} from "@openbookings/db/testing";
import { buildPropertyPageQuery } from "./hotel-page-data";

describeWithDb("hotel page query", () => {
  let db: Client;
  let ids: { propertyId: string; roomId: string; ratePlanId: string };
  let slug: string;

  beforeAll(async () => {
    db = new Client({ connectionString });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    await db.query("BEGIN");
    await applyPendingMigrations(db);
    ids = await seedProperty(db);
    slug = (await db.query<{ slug: string }>(`SELECT slug FROM properties WHERE id = $1`, [ids.propertyId])).rows[0].slug;
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  type Room = {
    featured_rate: { id: string; max_advance_booking: number | null; open_runs: [string, string][] } | null;
    rate_plans: { id: string; description: string | null }[];
  };
  async function room(): Promise<Room> {
    const [row] = await querySql<{ page_rooms: Room[] }>(db, buildPropertyPageQuery(slug));
    return row.page_rooms[0];
  }

  test("rooms come in the order the host gave them, by name where that is the same", async () => {
    await db.query(`UPDATE rooms SET name = 'B', sort_order = 1 WHERE id = $1`, [ids.roomId]);
    await db.query(
      `INSERT INTO rooms (property_id, name, base_occupancy, max_adults, max_children, total_units, is_active, sort_order)
       VALUES ($1, 'A', 2, 2, 0, 1, true, 1), ($1, 'Z', 2, 2, 0, 1, true, 0)`,
      [ids.propertyId],
    );
    const [row] = await querySql<{ page_rooms: { name: string }[] }>(db, buildPropertyPageQuery(slug));
    expect(row.page_rooms.map((r) => r.name)).toEqual(["Z", "A", "B"]);
  });

  test("no featured rate: null", async () => {
    expect((await room()).featured_rate).toBeNull();
  });

  test("a featured rate on sale comes with its booking window and the runs of nights it is open", async () => {
    await db.query(
      `UPDATE rate_plans SET description = 'Full board and the pools', max_advance_booking = 300 WHERE id = $1`,
      [ids.ratePlanId],
    );
    await db.query(`UPDATE rooms SET featured_rate_plan_id = $1 WHERE id = $2`, [ids.ratePlanId, ids.roomId]);
    // Closed from the 10th night on, so one run: yesterday to the 9th night from today.
    await db.query(
      `INSERT INTO rate_plan_restrictions (rate_plan_id, start_date, end_date, is_closed)
       VALUES ($1, CURRENT_DATE + 9, CURRENT_DATE + 800, true)`,
      [ids.ratePlanId],
    );
    const { rows } = await db.query<{ first: string; last: string }>(
      `SELECT (CURRENT_DATE - 1)::text AS first, (CURRENT_DATE + 8)::text AS last`,
    );
    const r = await room();
    expect(r.featured_rate).toEqual({
      id: ids.ratePlanId,
      min_advance_booking: null,
      max_advance_booking: 300,
      open_runs: [[rows[0].first, rows[0].last]],
    } as Room["featured_rate"]);
    expect(r.rate_plans[0].description).toBe("Full board and the pools");
  });

  test("a featured rate that is switched off isn't sent: guests can't book it", async () => {
    await db.query(`UPDATE rooms SET featured_rate_plan_id = $1 WHERE id = $2`, [ids.ratePlanId, ids.roomId]);
    // A second active rate, so the room still has one to sell.
    await db.query(
      `INSERT INTO rate_plans (room_id, name, bar_cents, is_refundable, is_active) VALUES ($1, 'Other', 100, true, true)`,
      [ids.roomId],
    );
    await db.query(`UPDATE rate_plans SET is_active = false WHERE id = $1`, [ids.ratePlanId]);
    expect((await room()).featured_rate).toBeNull();
  });

  test('the "from" price is never under the room\'s lowest price, and the page doesn\'t carry that price itself', async () => {
    await db.query(`UPDATE rooms SET min_price_cents = 12000 WHERE id = $1`, [ids.roomId]);
    await db.query(
      `INSERT INTO rate_plans (room_id, name, bar_cents, is_refundable, is_active)
       VALUES ($1, 'Higher', 15000, true, true), ($1, 'No price yet', 0, true, true)`,
      [ids.roomId],
    );
    const r = (await room()) as unknown as { rate_plans: { name: string; bar_cents: number }[] };
    expect(r.rate_plans.map((p) => [p.name, p.bar_cents])).toEqual([["No price yet", 0], ["Room only", 12000], ["Higher", 15000]]);
    expect(JSON.stringify(r)).not.toContain("min_price");
  });
});
