/** The rates grid shows the room's lowest price where rules go under it, as guests are quoted. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrations, connectionString, describeWithDb, seedProperty } from "@openbookings/db/testing";
import { RATES_SQL, buildRatePlan, type ModifierWithId, type RateQueryRow } from "./ari-query";

const FRIDAY = "2031-11-14";

describeWithDb("the grid and the room's lowest price", () => {
  let db: Client;
  let ids: { propertyId: string; roomId: string; ratePlanId: string };
  let owner: string;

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
    owner = `test-business-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type)
       VALUES ($1, 'Test business', $2, true, 'business'::account_type)`,
      [owner, `${owner}@example.test`],
    );
    await db.query(`UPDATE properties SET owner_user_id = $1 WHERE id = $2`, [owner, ids.propertyId]);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const half: ModifierWithId = {
    id: "rule-1",
    type: "day_of_week",
    adjustment_type: "percent",
    adjustment_value: -50,
    trigger_condition: { days_of_week: [5] },
    sort_order: 0,
    is_active: true,
  } as ModifierWithId;

  async function friday() {
    const { rows } = await db.query<RateQueryRow>(RATES_SQL, [owner, ids.propertyId, FRIDAY, FRIDAY]);
    expect(rows).toHaveLength(1);
    const plan = buildRatePlan(rows, [half], {
      stayLength: 1,
      today: "2031-10-01",
      isVisible: () => true,
      available: () => 5,
      roomClosure: () => null,
    } as unknown as Parameters<typeof buildRatePlan>[2]);
    return plan.cells[0]!;
  }

  test("a rule goes under it: the cell and its build-up stop at it", async () => {
    expect((await friday()).priceCents).toBe(5000);
    await db.query(`UPDATE rooms SET min_price_cents = 8000 WHERE id = $1`, [ids.roomId]);
    const cell = await friday();
    expect(cell.priceCents).toBe(8000);
    expect(cell.trace.at(-1)).toMatchObject({ label: "Lowest price", result_cents: 8000 });
  });
});
