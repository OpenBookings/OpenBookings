/**
 * clearDates against a real Postgres: taking some dates out of a host-set
 * range leaves the rest of that range as it was. Same harness as
 * ari-query.version.test.ts: one transaction per test, rolled back.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrations, connectionString, describeWithDb, seedProperty } from "@openbookings/db/testing";
import { clearDates } from "./clear-dates";

describeWithDb("clearDates", () => {
  let db: Client;
  let ids: { propertyId: string; roomId: string; ratePlanId: string };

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
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const july = () =>
    db.query(
      `INSERT INTO rate_overrides (rate_plan_id, label, start_date, end_date, price_per_night_cents, priority, created_by, created_at)
       VALUES ($1, 'Summer', '2031-07-01', '2031-07-31', 30000, 2, 'host-1', '2031-01-05T09:00:00Z')`,
      [ids.ratePlanId],
    );
  const prices = async () =>
    (
      await db.query(
        `SELECT start_date::text AS from, end_date::text AS to, price_per_night_cents::int AS cents, label, priority, created_by, created_at
         FROM rate_overrides WHERE rate_plan_id = $1 AND is_active ORDER BY start_date`,
        [ids.ratePlanId],
      )
    ).rows;

  test("a date inside a price range leaves the price on both sides, with who set it and when", async () => {
    await july();
    expect(await clearDates(db, "price", ids.ratePlanId, "2031-07-10", "2031-07-10")).toBe(1);
    const kept = { cents: 30000, label: "Summer", priority: 2, created_by: "host-1", created_at: new Date("2031-01-05T09:00:00Z") };
    expect(await prices()).toEqual([
      { from: "2031-07-01", to: "2031-07-09", ...kept },
      { from: "2031-07-11", to: "2031-07-31", ...kept },
    ]);
  });

  test("the first and the last date of a range leave one side only", async () => {
    await july();
    await clearDates(db, "price", ids.ratePlanId, "2031-07-01", "2031-07-01");
    await clearDates(db, "price", ids.ratePlanId, "2031-07-31", "2031-07-31");
    expect((await prices()).map((p) => [p.from, p.to])).toEqual([["2031-07-02", "2031-07-30"]]);
  });

  test("dates covering the whole range leave nothing; another range is untouched", async () => {
    await july();
    await db.query(
      `INSERT INTO rate_overrides (rate_plan_id, start_date, end_date, price_per_night_cents) VALUES ($1, '2031-09-01', '2031-09-02', 20000)`,
      [ids.ratePlanId],
    );
    expect(await clearDates(db, "price", ids.ratePlanId, "2031-06-20", "2031-08-05")).toBe(1);
    expect((await prices()).map((p) => [p.from, p.to])).toEqual([["2031-09-01", "2031-09-02"]]);
  });

  test("the cleared row itself is kept, switched off", async () => {
    await july();
    await clearDates(db, "price", ids.ratePlanId, "2031-07-10", "2031-07-10");
    const { rows } = await db.query(
      `SELECT start_date::text AS from, end_date::text AS to FROM rate_overrides WHERE rate_plan_id = $1 AND NOT is_active`,
      [ids.ratePlanId],
    );
    expect(rows).toEqual([{ from: "2031-07-01", to: "2031-07-31" }]);
  });

  test("reopening one date keeps the rest closed, and leaves stay rules alone", async () => {
    await db.query(
      `INSERT INTO rate_plan_restrictions (rate_plan_id, start_date, end_date, is_closed, min_stay, note) VALUES
         ($1, '2031-07-01', '2031-07-31', true, NULL, 'Renovation'), ($1, '2031-07-01', '2031-07-31', false, 3, NULL)`,
      [ids.ratePlanId],
    );
    await clearDates(db, "closure", ids.ratePlanId, "2031-07-10", "2031-07-12");
    const { rows } = await db.query(
      `SELECT start_date::text AS from, end_date::text AS to, is_closed, min_stay, note
       FROM rate_plan_restrictions WHERE rate_plan_id = $1 AND is_active ORDER BY is_closed DESC, start_date`,
      [ids.ratePlanId],
    );
    expect(rows).toEqual([
      { from: "2031-07-01", to: "2031-07-09", is_closed: true, min_stay: null, note: "Renovation" },
      { from: "2031-07-13", to: "2031-07-31", is_closed: true, min_stay: null, note: "Renovation" },
      { from: "2031-07-01", to: "2031-07-31", is_closed: false, min_stay: 3, note: null },
    ]);
  });

  test("lifting a stay rule on one date keeps every part of it on the others", async () => {
    await db.query(
      `INSERT INTO rate_plan_restrictions (rate_plan_id, start_date, end_date, min_stay, max_stay, closed_to_arrival, closed_to_departure)
       VALUES ($1, '2031-07-01', '2031-07-03', 2, 7, true, true)`,
      [ids.ratePlanId],
    );
    await clearDates(db, "stayRule", ids.ratePlanId, "2031-07-01", "2031-07-02");
    const { rows } = await db.query(
      `SELECT start_date::text AS from, end_date::text AS to, min_stay, max_stay, closed_to_arrival AS cta, closed_to_departure AS ctd
       FROM rate_plan_restrictions WHERE rate_plan_id = $1 AND is_active`,
      [ids.ratePlanId],
    );
    expect(rows).toEqual([{ from: "2031-07-03", to: "2031-07-03", min_stay: 2, max_stay: 7, cta: true, ctd: true }]);
  });

  test("reopening one date of a closed room type keeps the rest closed", async () => {
    await db.query(`INSERT INTO room_closures (room_id, start_date, end_date, note) VALUES ($1, '2031-07-01', '2031-07-05', 'Paint')`, [ids.roomId]);
    await clearDates(db, "roomClosure", ids.roomId, "2031-07-03", "2031-07-03");
    const { rows } = await db.query(
      `SELECT start_date::text AS from, end_date::text AS to, note FROM room_closures WHERE room_id = $1 AND is_active ORDER BY start_date`,
      [ids.roomId],
    );
    expect(rows).toEqual([
      { from: "2031-07-01", to: "2031-07-02", note: "Paint" },
      { from: "2031-07-04", to: "2031-07-05", note: "Paint" },
    ]);
  });

  // The second of two hosts reopening dates in one range must wait before it
  // looks for the range: looking first, it would miss the rows the first one
  // just split it into, and leave its own date closed.
  test("the room type or rate plan is locked before its ranges are read", async () => {
    const sent: string[] = [];
    const spy = { query: (sql: string, values?: unknown[]) => (sent.push(sql), db.query(sql, values)) } as typeof db;
    await clearDates(spy, "roomClosure", ids.roomId, "2031-07-03", "2031-07-03");
    await clearDates(spy, "price", ids.ratePlanId, "2031-07-03", "2031-07-03");
    expect(sent).toHaveLength(4);
    expect(sent[0]).toMatch(/FROM rooms WHERE id = \$1 FOR NO KEY UPDATE/);
    expect(sent[2]).toMatch(/FROM rate_plans WHERE id = \$1 FOR NO KEY UPDATE/);
  });
});
