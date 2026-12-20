/**
 * The Overview's Non-refundable notice (NIGHTS_SQL and its assembly) against a
 * real Postgres. Which nights count is decided in SQL (published rooms that
 * sell both kinds of rate, a date's own price over the base rate, closed
 * nights), so a fake database could only echo it back.
 *
 * Same harness as the other R&A suites: every test inside a transaction that
 * is rolled back, skipped locally without DATABASE_URL. Fixture dates sit in
 * 2031, and `today` is fixed, so nothing depends on the real date.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Client } from "pg";
import type { SessionLike } from "@openbookings/authz";
import { applyAriBatch, connectApp } from "@openbookings/db/apps";
import { applyPendingMigrations } from "../../_lib/pending-migrations";
import { loadNonRefundableNights } from "./non-refundable-query";

const connectionString = process.env.DATABASE_URL;

if (!connectionString && process.env.CI) {
  throw new Error("DATABASE_URL is not set but CI is. The Verify job must provide a database for this suite.");
}

const describeWithDb = connectionString ? describe : describe.skip;

const TODAY = "2031-12-20";

describeWithDb("loadNonRefundableNights", () => {
  let db: Client;
  let owner: string;
  let propertyId: string;
  let roomId: string;
  let flexible: string;
  let saver: string;

  const session = (): SessionLike => ({ user: { id: owner, account_type: "business" } });
  /** getPropertyScopedDb's shape, bound to this transaction and the test property. */
  const scoped = () => ({
    query: async <T,>(sql: string, values: unknown[] = []) =>
      (await db.query(sql, [owner, propertyId, ...values])).rows as T[],
  });
  const load = () => loadNonRefundableNights(session(), propertyId, "Europe/Amsterdam", { db: scoped(), today: TODAY });

  async function plan(room: string, name: string, barCents: number, isRefundable: boolean): Promise<string> {
    const r = await db.query<{ id: string }>(
      `INSERT INTO rate_plans (room_id, name, bar_cents, is_refundable, is_active)
       VALUES ($1, $2, $3, $4, true) RETURNING id`,
      [room, name, barCents, isRefundable],
    );
    return r.rows[0].id;
  }

  async function room(name: string, published = true): Promise<string> {
    const r = await db.query<{ id: string }>(
      `INSERT INTO rooms (property_id, name, base_occupancy, max_adults, total_units, is_active, room_type)
       VALUES ($1, $2, 2, 2, 5, $3, 'double') RETURNING id`,
      [propertyId, name, published],
    );
    return r.rows[0].id;
  }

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
    owner = `test-business-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type)
       VALUES ($1, 'Test business', $2, true, 'business'::account_type)`,
      [owner, `${owner}@example.test`],
    );
    propertyId = (
      await db.query<{ id: string }>(
        `INSERT INTO properties
           (name, slug, address_line_1, city, country, timezone, location,
            check_in_time, check_out_time, owner_user_id, is_active)
         VALUES ('Test Property', $1, '1 Test Street', 'Amsterdam', 'NL', 'Europe/Amsterdam',
                 ST_SetSRID(ST_MakePoint(4.9041, 52.3676), 4326), '15:00', '11:00', $2, true)
         RETURNING id`,
        [`test-property-${crypto.randomUUID()}`, owner],
      )
    ).rows[0].id;
    roomId = await room("Superior");
    flexible = await plan(roomId, "Flexible", 19610, true);
    saver = await plan(roomId, "Saver", 12720, false);
  });

  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  test("nothing to report while non-refundable is cheaper every night", async () => {
    expect(await load()).toEqual([]);
  });

  test("counts the nights a date price puts non-refundable above, from the first one", async () => {
    await db.query(
      `INSERT INTO rate_overrides (rate_plan_id, start_date, end_date, price_per_night_cents, created_by)
       VALUES ($1, '2031-12-24', '2031-12-26', 20000, $2)`,
      [saver, owner],
    );
    expect(await load()).toEqual([
      {
        roomId,
        roomName: "Superior",
        rateId: saver,
        rateName: "Saver",
        comparableName: "Flexible",
        nights: 3,
        allMore: true,
        firstDate: "2031-12-24",
      },
    ]);
  });

  test("a night the non-refundable rate is closed doesn't count, nor one the comparable rate is closed", async () => {
    await db.query(
      `INSERT INTO rate_overrides (rate_plan_id, start_date, end_date, price_per_night_cents, created_by)
       VALUES ($1, '2031-12-24', '2031-12-26', 20000, $2)`,
      [saver, owner],
    );
    await db.query(
      `INSERT INTO rate_plan_restrictions (rate_plan_id, start_date, end_date, is_closed, created_by)
       VALUES ($1, '2031-12-24', '2031-12-24', TRUE, $3), ($2, '2031-12-25', '2031-12-25', TRUE, $3)`,
      [saver, flexible, owner],
    );
    expect(await load()).toMatchObject([{ nights: 1, firstDate: "2031-12-26" }]);
  });

  test("draft rooms, rooms without a refundable rate, and switched-off rates are left out", async () => {
    await db.query(`UPDATE rate_plans SET bar_cents = 30000 WHERE id = $1`, [saver]);
    await db.query(`UPDATE rate_plans SET is_active = false WHERE id = $1`, [flexible]);
    expect(await load()).toEqual([]);

    const draft = await room("Draft", false);
    await plan(draft, "Flexible", 10000, true);
    await plan(draft, "Saver", 20000, false);
    expect(await load()).toEqual([]);
  });

  test("on a hotel a connected app manages, the app's prices count and ours don't", async () => {
    // Ours say all year; the app says otherwise.
    await db.query(`UPDATE rate_plans SET bar_cents = 30000 WHERE id = $1`, [saver]);
    const now = new Date(`${TODAY}T10:00:00Z`);
    const { installation } = await connectApp(db, { propertyId, appKey: "siteminder", userId: owner, sendUpcoming: true, now });
    const code = async (id: string) =>
      (await db.query<{ code: string }>(`SELECT channel_code AS code FROM rate_plans WHERE id = $1`, [id])).rows[0].code;
    const rate = async (id: string, from: string, to: string, priceCents: number) => ({
      ratePlanCode: await code(id),
      from,
      to,
      priceCents,
      extraAdultCents: null,
      extraChildCents: null,
    });
    const applied = await applyAriBatch(
      db,
      installation,
      {
        inventory: [],
        rates: [
          await rate(flexible, "2031-12-20", "2031-12-27", 20000),
          await rate(saver, "2031-12-20", "2031-12-25", 17000),
          await rate(saver, "2031-12-26", "2031-12-27", 21000),
        ],
        restrictions: [],
      },
      now,
    );
    expect(applied.ok).toBe(true);
    expect(await load()).toMatchObject([{ rateId: saver, nights: 2, firstDate: "2031-12-26" }]);
  });

  test("the lowest price counts: two rates lifted to it cost the same, so there is nothing cheaper about the Non-refundable one", async () => {
    expect(await load()).toEqual([]);
    await db.query(`UPDATE rooms SET min_price_cents = 20000 WHERE id = $1`, [roomId]);
    expect(await load()).toHaveLength(1);
  });
});
