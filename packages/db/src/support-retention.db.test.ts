/**
 * Support conversations are kept for SUPPORT_CONVERSATION_RETENTION_YEARS
 * after their last message. Chatwoot holds the conversations; these are our
 * own copies: the ticket rows (title, last-message preview) and the link
 * from a host account to its Chatwoot contact.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import {
  SUPPORT_CONVERSATION_RETENTION_YEARS,
  forgetSupportContacts,
  forgetSupportConversations,
  purgeStaleSupportTickets,
} from "./support-tickets";
import { applyPendingMigrations, connectionString, describeWithDb } from "./testing/db-harness";

describeWithDb("support conversation retention", () => {
  let db: Client;
  let orgId: string;
  let userId: string;
  const run = <T>(text: string, values?: unknown[]) => db.query(text, values).then((r) => r.rows as T[]);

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
    orgId = `test-sr-org-${crypto.randomUUID()}`;
    userId = `test-sr-${crypto.randomUUID()}`;
    await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Org', $1, now())`, [orgId]);
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'Host', $2, true, 'business')`,
      [userId, `${userId}@example.test`],
    );
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const conversation = () => 900_000_000 + Math.floor(Math.random() * 99_999_999);
  const ticket = async (conversationId: number, lastActivityDaysAgo: number) => {
    await db.query(
      `INSERT INTO support_tickets (organization_id, opened_by_user_id, chatwoot_conversation_id, category, title,
                                    last_message_preview, last_activity_at)
       VALUES ($1, $2, $3, 'other', 'Help', 'Preview', now() - make_interval(days => $4))`,
      [orgId, userId, conversationId, lastActivityDaysAgo],
    );
    await db.query(
      `INSERT INTO support_ticket_reads (ticket_id, user_id, last_seen_at)
       SELECT id, $2, now() FROM support_tickets WHERE chatwoot_conversation_id = $1`,
      [conversationId, userId],
    );
  };
  const tickets = async (ids: number[]) =>
    (
      await db.query<{ id: string }>(
        `SELECT chatwoot_conversation_id::int AS id FROM support_tickets
          WHERE chatwoot_conversation_id = ANY($1::bigint[]) ORDER BY 1`,
        [ids],
      )
    ).rows.map((r) => Number(r.id));

  test("forgets the tickets of deleted conversations, with their read state", async () => {
    const [a, b] = [conversation(), conversation()];
    await ticket(a, 1000);
    await ticket(b, 1000);
    expect(await forgetSupportConversations([a], { query: run })).toBe(1);
    expect(await tickets([a, b])).toEqual([b]);
    const reads = await db.query(`SELECT 1 FROM support_ticket_reads r JOIN support_tickets t ON t.id = r.ticket_id WHERE t.chatwoot_conversation_id = $1`, [a]);
    expect(reads.rowCount).toBe(0);
    expect(await forgetSupportConversations([], { query: run })).toBe(0);
  });

  test(`deletes tickets with no activity for ${SUPPORT_CONVERSATION_RETENTION_YEARS} years`, async () => {
    const days = 365 * SUPPORT_CONVERSATION_RETENTION_YEARS;
    const [old, recent] = [conversation(), conversation()];
    await ticket(old, days + 2);
    await ticket(recent, days - 2);
    expect(await purgeStaleSupportTickets({ query: run })).toBeGreaterThanOrEqual(1);
    expect(await tickets([old, recent])).toEqual([recent]);
  });

  test("forgets the link to a deleted Chatwoot contact", async () => {
    const contactId = 800_000_000 + Math.floor(Math.random() * 99_999_999);
    await db.query(
      `INSERT INTO support_contacts (user_id, chatwoot_contact_id, source_id, pubsub_token) VALUES ($1, $2, 's', 'p')`,
      [userId, contactId],
    );
    expect(await forgetSupportContacts([contactId], { query: run })).toBe(1);
    const left = await db.query(`SELECT 1 FROM support_contacts WHERE user_id = $1`, [userId]);
    expect(left.rowCount).toBe(0);
  });
});
