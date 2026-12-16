/**
 * The support panel's lists against a real Postgres: "Show more" reaches
 * every ticket, open and resolved, however many there are.
 * Rolled back per test; skipped locally without DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrations, connectionString, describeWithDb } from "@openbookings/db/testing";
import { panelTickets, PANEL_LIST_LIMIT, resolvedTickets, type SupportScope } from "./tickets";

let db: Client;

describeWithDb("support panel lists", () => {
  let scope: SupportScope;
  let orgId: string;
  let userId: string;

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
    orgId = `test-panel-org-${crypto.randomUUID()}`;
    userId = `test-panel-${crypto.randomUUID()}`;
    await db.query(`INSERT INTO organization (id, name, slug, "createdAt") VALUES ($1, 'Org', $1, now())`, [orgId]);
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'Host', $2, true, 'business'::account_type)`,
      [userId, `${userId}@example.test`],
    );
    scope = {
      orgId,
      userId,
      canSeeAll: false,
      db: {
        query: async (sql: string, values: unknown[] = []) => (await db.query(sql, [orgId, ...values])).rows,
        queryOne: async (sql: string, values: unknown[] = []) => (await db.query(sql, [orgId, ...values])).rows[0] ?? null,
      },
    } as unknown as SupportScope;
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  /** `count` tickets of the host's in `status`, one minute apart. */
  async function tickets(count: number, status: "open" | "resolved") {
    await db.query(
      `INSERT INTO support_tickets
         (organization_id, opened_by_user_id, chatwoot_conversation_id, category, title, status, last_activity_at)
       SELECT $1, $2, (SELECT coalesce(max(chatwoot_conversation_id), 0) FROM support_tickets) + n,
              'other', 'Ticket ' || n, $3, now() - n * interval '1 minute'
         FROM generate_series(1, $4::int) AS n`,
      [orgId, userId, status, count],
    );
  }

  test("open: more than one load's worth are all reachable", async () => {
    await tickets(PANEL_LIST_LIMIT + 3, "open");
    const first = await panelTickets(scope);
    expect(first.openTickets).toHaveLength(PANEL_LIST_LIMIT);
    expect(first.openMore).toBe(true);

    const all = await panelTickets(scope, PANEL_LIST_LIMIT * 2);
    expect(all.openTickets).toHaveLength(PANEL_LIST_LIMIT + 3);
    expect(all.openMore).toBe(false);
  });

  test("resolved: no cap, so Show more ends once every ticket is loaded", async () => {
    await tickets(230, "resolved");
    const page = await resolvedTickets(scope, 220);
    expect(page.tickets).toHaveLength(220);
    expect(page.more).toBe(true);

    const all = await resolvedTickets(scope, 240);
    expect(all.tickets).toHaveLength(230);
    expect(all.more).toBe(false);
    expect(new Set(all.tickets.map((t) => t.id)).size).toBe(230);
  });
});
