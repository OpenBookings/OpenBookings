/**
 * drizzle/0074_featured_rate.sql: a room's featured rate, and the open-night
 * runs (rate-open-nights.ts) the hotel page and the rooms dashboard read for
 * it. Closures of the rate and of its room both end a run; inactive closures
 * and other rates' closures don't.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { openRunsSql } from "./rate-open-nights";
import { applyPendingMigrations, describeWithDb, connectionString, seedProperty } from "./testing/db-harness";

describeWithDb("0074 featured rate", () => {
  let db: Client;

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
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const featuredOf = async (roomId: string) =>
    (await db.query<{ id: string | null }>(`SELECT featured_rate_plan_id AS id FROM rooms WHERE id = $1`, [roomId]))
      .rows[0].id;

  test("a room starts with no featured rate, and a deleted rate clears it", async () => {
    const { roomId, ratePlanId } = await seedProperty(db);
    expect(await featuredOf(roomId)).toBeNull();
    await db.query(`UPDATE rooms SET featured_rate_plan_id = $1 WHERE id = $2`, [ratePlanId, roomId]);
    expect(await featuredOf(roomId)).toBe(ratePlanId);
    await db.query(`DELETE FROM rate_plans WHERE id = $1`, [ratePlanId]);
    expect(await featuredOf(roomId)).toBeNull();
  });

  test("open runs: the nights no active closure of the rate or its room covers", async () => {
    const { roomId, ratePlanId } = await seedProperty(db);
    const other = (
      await db.query<{ id: string }>(
        `INSERT INTO rate_plans (room_id, name, bar_cents, is_refundable) VALUES ($1, 'Other', 100, true) RETURNING id`,
        [roomId],
      )
    ).rows[0].id;
    await db.query(
      `INSERT INTO rate_plan_restrictions (rate_plan_id, start_date, end_date, is_closed, is_active, min_stay) VALUES
         ($1, '2031-01-01', '2031-12-22', true, true, NULL),
         ($1, '2031-12-28', '2032-12-31', true, true, NULL),
         -- Not closures of this rate's nights: inactive, a stay rule, another rate.
         ($1, '2031-12-23', '2031-12-27', true, false, NULL),
         ($1, '2031-12-23', '2031-12-27', false, true, 2),
         ($2, '2031-12-24', '2031-12-24', true, true, NULL)`,
      [ratePlanId, other],
    );
    await db.query(
      `INSERT INTO room_closures (room_id, start_date, end_date, is_active) VALUES ($1, '2031-12-25', '2031-12-25', true)`,
      [roomId],
    );
    const runs = await db.query<{ runs: [string, string][] }>(
      `SELECT ${openRunsSql("$1", "$2", "$3", 365)} AS runs`,
      [ratePlanId, roomId, "2031-12-13"],
    );
    expect(runs.rows[0].runs).toEqual([
      ["2031-12-23", "2031-12-24"],
      ["2031-12-26", "2031-12-27"],
    ]);
  });

  test("open runs: no closure at all is one run over the whole window", async () => {
    const { roomId, ratePlanId } = await seedProperty(db);
    const runs = await db.query<{ runs: [string, string][] }>(
      `SELECT ${openRunsSql("$1", "$2", "$3", 10)} AS runs`,
      [ratePlanId, roomId, "2031-12-13"],
    );
    expect(runs.rows[0].runs).toEqual([["2031-12-13", "2031-12-22"]]);
  });
});
