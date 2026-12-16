/**
 * Support drafts against a real Postgres: a change of a draft's topic or tag
 * claims it, Send leaves a claimed draft alone, and the nightly cleanup only
 * forgets drafts it closed. Rolled back per test; skipped without DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import {
  claimSupportTicketDraft,
  forgetSupportTicketDrafts,
  saveSupportTicketDraft,
  staleSupportTicketDrafts,
  SUPPORT_DRAFT_MAX_AGE_MS,
  takeSupportTicketDraft,
  updateSupportTicketDraftAttributes,
} from "./support-tickets";
import { applyPendingMigrations, connectionString, describeWithDb } from "./testing/db-harness";

describeWithDb("support ticket drafts", () => {
  let db: Client;
  let orgId: string;
  let userId: string;
  let conversationId: number;
  const run = <T>(text: string, values?: unknown[]) => db.query(text, values).then((r) => r.rows as T[]);
  const deps = { query: run };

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
    orgId = `test-std-org-${crypto.randomUUID()}`;
    userId = `test-std-${crypto.randomUUID()}`;
    conversationId = 900_000_000 + Math.floor(Math.random() * 99_999_999);
    await saveSupportTicketDraft(userId, { organizationId: orgId, conversationId, attributes: { category: "bookings" } }, deps);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  test("a change claims the draft and gets what's on it; a second change can't claim it meanwhile", async () => {
    expect(await claimSupportTicketDraft(userId, conversationId, 60_000, deps)).toEqual({ category: "bookings" });
    expect(await claimSupportTicketDraft(userId, conversationId, 60_000, deps)).toBeNull();
  });

  test("Send leaves a claimed draft alone, and takes it once the change is recorded", async () => {
    await claimSupportTicketDraft(userId, conversationId, 60_000, deps);
    expect(await takeSupportTicketDraft(userId, orgId, new Date(), deps)).toBeNull();

    await updateSupportTicketDraftAttributes(userId, conversationId, { category: "payments" }, deps);
    const taken = await takeSupportTicketDraft(userId, orgId, new Date(), deps);
    expect(taken).toMatchObject({ conversation_id: conversationId, attributes: { category: "payments" } });
  });

  test("an expired claim counts as free", async () => {
    await db.query(`UPDATE support_ticket_drafts SET updating_until = now() - interval '1 second' WHERE user_id = $1`, [userId]);
    expect(await claimSupportTicketDraft(userId, conversationId, 60_000, deps)).not.toBeNull();
  });

  test("a change can't claim a draft Send took", async () => {
    await takeSupportTicketDraft(userId, orgId, new Date(), deps);
    expect(await claimSupportTicketDraft(userId, conversationId, 60_000, deps)).toBeNull();
  });

  test("the cleanup lists stale drafts without removing them, and forgets only what it's told", async () => {
    const later = new Date(Date.now() + SUPPORT_DRAFT_MAX_AGE_MS + 60_000);
    const stale = await staleSupportTicketDrafts(later, deps);
    expect(stale.map((d) => d.conversationId)).toContain(conversationId);
    expect(await forgetSupportTicketDrafts([], later, deps)).toBe(0);
    expect((await run(`SELECT 1 FROM support_ticket_drafts WHERE user_id = $1`, [userId])).length).toBe(1);

    expect(await forgetSupportTicketDrafts([conversationId], later, deps)).toBe(1);
    expect((await run(`SELECT 1 FROM support_ticket_drafts WHERE user_id = $1`, [userId])).length).toBe(0);
  });

  test("the cleanup doesn't forget a draft the host picked up again", async () => {
    const later = new Date(Date.now() + SUPPORT_DRAFT_MAX_AGE_MS + 60_000);
    // Picked up again after the cleanup listed it: its clock restarts past `later`'s cutoff.
    await db.query(`UPDATE support_ticket_drafts SET created_at = $2 WHERE user_id = $1`, [userId, later]);
    expect(await forgetSupportTicketDrafts([conversationId], later, deps)).toBe(0);
  });
});
