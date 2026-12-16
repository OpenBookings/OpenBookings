/**
 * The app's ticket row against a stand-in the support webhook wrote first:
 * the app's topic, tagged item and title fill it in. Rolled back per test;
 * skipped without DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { insertSupportTicket, SUPPORT_BACKFILL_TITLE, type NewSupportTicket } from "./support-tickets";
import { applyPendingMigrations, connectionString, describeWithDb } from "./testing/db-harness";

describeWithDb("insertSupportTicket after the webhook's stand-in", () => {
  let db: Client;
  let orgId: string;
  let userId: string;
  const run = <T>(text: string, values?: unknown[]) => db.query(text, values).then((r) => r.rows as T[]);
  const conversation = () => 900_000_000 + Math.floor(Math.random() * 99_999_999);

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
    orgId = `test-sti-org-${crypto.randomUUID()}`;
    userId = `test-sti-${crypto.randomUUID()}`;
    await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Org', $1, now())`, [orgId]);
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'Host', $2, true, 'business')`,
      [userId, `${userId}@example.test`],
    );
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const standIn = (id: number, opener = userId) =>
    db.query(
      `INSERT INTO support_tickets (organization_id, opened_by_user_id, chatwoot_conversation_id, category, title)
       VALUES ($1, $2, $3, 'bookings', $4)`,
      [orgId, opener, id, SUPPORT_BACKFILL_TITLE],
    );
  const appRow = (id: number): NewSupportTicket => ({
    organizationId: orgId,
    propertyId: null,
    openedByUserId: userId,
    conversationId: id,
    category: "payments",
    linkedType: "booking",
    linkedId: "0a1b2c3d-1111-4222-8333-444455556666",
    followUpOf: null,
    title: "Payment · Booking OB-0A1B-2C3D",
    status: "pending",
  });
  const row = async (id: number) =>
    (await db.query(`SELECT id, title, category, linked_type, linked_id FROM support_tickets WHERE chatwoot_conversation_id = $1`, [id]))
      .rows[0];

  test("fills in the stand-in: topic, tagged booking and title", async () => {
    const id = conversation();
    await standIn(id);
    const ticketId = await insertSupportTicket(appRow(id), { query: run });
    expect(await row(id)).toEqual({
      id: ticketId,
      title: "Payment · Booking OB-0A1B-2C3D",
      category: "payments",
      linked_type: "booking",
      linked_id: "0a1b2c3d-1111-4222-8333-444455556666",
    });
  });

  test("keeps a title Roy already wrote", async () => {
    const id = conversation();
    await standIn(id);
    await db.query(`UPDATE support_tickets SET title = 'Was this booking paid for' WHERE chatwoot_conversation_id = $1`, [id]);
    await insertSupportTicket(appRow(id), { query: run });
    expect((await row(id)).title).toBe("Was this booking paid for");
  });

  test("leaves someone else's row alone", async () => {
    const id = conversation();
    const other = `test-sti-other-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'Other', $2, true, 'business')`,
      [other, `${other}@example.test`],
    );
    await standIn(id, other);
    await insertSupportTicket(appRow(id), { query: run });
    expect(await row(id)).toMatchObject({ title: SUPPORT_BACKFILL_TITLE, category: "bookings", linked_id: null });
  });

  test("a fresh row is written as is", async () => {
    const id = conversation();
    await insertSupportTicket(appRow(id), { query: run });
    expect((await row(id)).title).toBe("Payment · Booking OB-0A1B-2C3D");
  });
});
