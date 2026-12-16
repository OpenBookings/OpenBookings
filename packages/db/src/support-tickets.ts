import { query } from "./index";

/**
 * Host support tickets (apps/business) — the writes that happen by Chatwoot
 * conversation id: from the support webhook in apps/support-bot, and from the
 * business app's server code *after* it has authorized the session against
 * the ticket. Nothing here checks who is asking; callers must.
 *
 * Org-scoped reads for the business UI live in apps/business, behind
 * getOrgScopedDb, not here.
 */

export type SupportTicketStatus = "pending" | "open" | "snoozed" | "resolved";
export type SupportSenderType = "contact" | "agent_bot" | "user";
export type SupportLinkedType = "booking" | "listing";

export const SUPPORT_TICKET_STATUSES: readonly SupportTicketStatus[] = [
  "pending",
  "open",
  "snoozed",
  "resolved",
];

export function isSupportTicketStatus(value: unknown): value is SupportTicketStatus {
  return typeof value === "string" && (SUPPORT_TICKET_STATUSES as readonly string[]).includes(value);
}

/** Previews are one line and short; the full text stays in Chatwoot. */
export const SUPPORT_PREVIEW_MAX = 140;

export function supportPreview(content: string | null | undefined): string | null {
  const line = (content ?? "").replace(/\s+/g, " ").trim();
  if (!line) return null;
  return line.length > SUPPORT_PREVIEW_MAX ? `${line.slice(0, SUPPORT_PREVIEW_MAX - 1)}…` : line;
}

export type SupportContactRow = {
  user_id: string;
  chatwoot_contact_id: number;
  source_id: string;
  pubsub_token: string;
};

export async function getSupportContact(userId: string): Promise<SupportContactRow | null> {
  const rows = await query<SupportContactRow>(
    `SELECT user_id, chatwoot_contact_id::int AS chatwoot_contact_id, source_id, pubsub_token
       FROM support_contacts WHERE user_id = $1`,
    [userId],
  );
  return rows[0] ?? null;
}

/**
 * Store the user's Chatwoot contact. First writer wins: if two tabs raced to
 * create the contact, the second insert is a no-op and both get the stored
 * row back, so the user keeps one source_id for good.
 */
export async function saveSupportContact(contact: SupportContactRow): Promise<SupportContactRow> {
  await query(
    `INSERT INTO support_contacts (user_id, chatwoot_contact_id, source_id, pubsub_token)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id) DO NOTHING`,
    [contact.user_id, contact.chatwoot_contact_id, contact.source_id, contact.pubsub_token],
  );
  const stored = await getSupportContact(contact.user_id);
  if (!stored) throw new Error("support contact vanished after insert");
  return stored;
}

export type NewSupportTicket = {
  organizationId: string;
  propertyId: string | null;
  openedByUserId: string | null;
  conversationId: number;
  category: string;
  linkedType: SupportLinkedType | null;
  linkedId: string | null;
  followUpOf: string | null;
  title: string;
  status: SupportTicketStatus;
  lastMessage?: { at: Date; preview: string | null; sender: SupportSenderType } | null;
};

/** The title the support webhook gives a ticket row it writes before the app's own lands. */
export const SUPPORT_BACKFILL_TITLE = "Support request";

/**
 * Insert a ticket for a conversation. Idempotent on the conversation id, so
 * the server action and the webhook backfill can both call it. Returns the
 * ticket id either way.
 */
export async function insertSupportTicket(
  ticket: NewSupportTicket,
  deps: { query?: RetentionQuery } = {},
): Promise<string> {
  const run = deps.query ?? query;
  const last = ticket.lastMessage ?? null;
  // The support webhook may have written a stand-in row first (it hears of
  // the conversation before the app's insert lands). The app knows more: its
  // topic, tagged item, follow-up and title fill that row in. A title other
  // than the stand-in's (Roy's, written from the first message) stays.
  const rows = await run<{ id: string }>(
    `INSERT INTO support_tickets (
       organization_id, property_id, opened_by_user_id, chatwoot_conversation_id,
       category, linked_type, linked_id, follow_up_of, title, status,
       last_message_at, last_message_preview, last_message_sender, last_activity_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz, $12, $13, COALESCE($11::timestamptz, now()))
     ON CONFLICT (chatwoot_conversation_id) DO UPDATE SET
       category = EXCLUDED.category,
       linked_type = EXCLUDED.linked_type,
       linked_id = EXCLUDED.linked_id,
       follow_up_of = EXCLUDED.follow_up_of,
       property_id = COALESCE(EXCLUDED.property_id, support_tickets.property_id),
       title = CASE WHEN support_tickets.title = $14 THEN EXCLUDED.title ELSE support_tickets.title END,
       updated_at = now()
     WHERE support_tickets.organization_id = EXCLUDED.organization_id
       AND support_tickets.opened_by_user_id IS NOT DISTINCT FROM EXCLUDED.opened_by_user_id
     RETURNING id`,
    [
      ticket.organizationId,
      ticket.propertyId,
      ticket.openedByUserId,
      ticket.conversationId,
      ticket.category,
      ticket.linkedType,
      ticket.linkedId,
      ticket.followUpOf,
      ticket.title,
      ticket.status,
      last?.at ?? null,
      last?.preview ?? null,
      last?.sender ?? null,
      SUPPORT_BACKFILL_TITLE,
    ],
  );
  if (rows[0]) return rows[0].id;
  const existing = await run<{ id: string }>(
    `SELECT id FROM support_tickets WHERE chatwoot_conversation_id = $1`,
    [ticket.conversationId],
  );
  if (!existing[0]) throw new Error("support ticket vanished after insert");
  return existing[0].id;
}

export type SupportTicketRef = {
  id: string;
  organization_id: string;
  opened_by_user_id: string | null;
  status: SupportTicketStatus;
};

export async function findSupportTicketByConversation(
  conversationId: number,
): Promise<SupportTicketRef | null> {
  const rows = await query<SupportTicketRef>(
    `SELECT id, organization_id, opened_by_user_id, status
       FROM support_tickets WHERE chatwoot_conversation_id = $1`,
    [conversationId],
  );
  return rows[0] ?? null;
}

/**
 * Apply a Chatwoot status. The first move from `pending` to `open` stamps
 * `handed_off_at` (the "went to the support team" line); every resolve stamps
 * `resolved_at`. Returns false when no ticket has that conversation.
 */
export async function applySupportTicketStatus(
  conversationId: number,
  status: SupportTicketStatus,
  at: Date = new Date(),
): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `UPDATE support_tickets SET
       handed_off_at = CASE
         WHEN $2::text IN ('open', 'snoozed') AND status = 'pending' AND handed_off_at IS NULL
           THEN $3::timestamptz
         ELSE handed_off_at END,
       resolved_at = CASE WHEN $2::text = 'resolved' THEN $3::timestamptz ELSE resolved_at END,
       status = $2::text,
       last_activity_at = GREATEST(last_activity_at, $3::timestamptz),
       updated_at = now()
     WHERE chatwoot_conversation_id = $1
     RETURNING id`,
    [conversationId, status, at],
  );
  return rows.length > 0;
}

/**
 * Record a newer last message. Older deliveries (a webhook retry, a reload
 * racing the webhook) never overwrite a newer one. Returns the ticket when it
 * changed, null otherwise.
 */
export async function recordSupportTicketMessage(
  conversationId: number,
  message: { at: Date; content: string | null; sender: SupportSenderType },
): Promise<{ id: string; opened_by_user_id: string | null } | null> {
  const rows = await query<{ id: string; opened_by_user_id: string | null }>(
    `UPDATE support_tickets SET
       last_message_at = $2::timestamptz,
       last_message_preview = $3::text,
       last_message_sender = $4::text,
       last_activity_at = GREATEST(last_activity_at, $2::timestamptz),
       updated_at = now()
     WHERE chatwoot_conversation_id = $1
       AND (last_message_at IS NULL OR last_message_at <= $2::timestamptz)
     RETURNING id, opened_by_user_id`,
    [conversationId, message.at, supportPreview(message.content) ?? "Attachment", message.sender],
  );
  return rows[0] ?? null;
}

/** Move the user's read marker forward (never back). */
export async function markSupportTicketSeen(
  ticketId: string,
  userId: string,
  at: Date = new Date(),
): Promise<void> {
  await query(
    `INSERT INTO support_ticket_reads (ticket_id, user_id, last_seen_at)
     VALUES ($1, $2, $3)
     ON CONFLICT (ticket_id, user_id)
     DO UPDATE SET last_seen_at = GREATEST(support_ticket_reads.last_seen_at, EXCLUDED.last_seen_at)`,
    [ticketId, userId, at],
  );
}

export type ReplyNotification = {
  ticket_id: string;
  conversation_id: number;
  email: string;
  first_name: string | null;
};

/**
 * Claim the reply email for a message, atomically. Returns the recipient only
 * when all of these hold, and stamps last_notified_at in the same statement so
 * two workers can't both send:
 *
 * - the opener hasn't seen the ticket since the message arrived;
 * - no email went out for this ticket in the last hour;
 * - the opener is still a member of the ticket's org (a link they can't open
 *   is worse than no email).
 */
export async function claimSupportReplyNotification(
  conversationId: number,
  messageAt: Date,
): Promise<ReplyNotification | null> {
  const rows = await query<ReplyNotification>(
    `UPDATE support_tickets t
        SET last_notified_at = now()
       FROM "user" u
      WHERE t.chatwoot_conversation_id = $1
        AND u.id = t.opened_by_user_id
        AND (t.last_notified_at IS NULL OR t.last_notified_at < now() - interval '1 hour')
        AND NOT EXISTS (
          SELECT 1 FROM support_ticket_reads r
           WHERE r.ticket_id = t.id AND r.user_id = t.opened_by_user_id AND r.last_seen_at >= $2::timestamptz
        )
        AND EXISTS (
          SELECT 1 FROM "member" m
           WHERE m."organizationId" = t.organization_id AND m."userId" = t.opened_by_user_id
        )
      RETURNING t.id AS ticket_id, t.chatwoot_conversation_id::int AS conversation_id, u.email, u.first_name`,
    [conversationId, messageAt],
  );
  return rows[0] ?? null;
}

/**
 * Webhook backfill: create the ticket row for a conversation the business
 * app created but failed to record. Only trusts what it can verify:
 *
 * - the opener (the HMAC-verified contact identifier) must be a member of
 *   the org named in the conversation's custom attributes — a contact can set
 *   its own custom attributes through the public API, so the org id alone
 *   proves nothing;
 * - the property is kept only if it belongs to that org;
 * - linked items and follow-ups are dropped, since nothing here can check them.
 *
 * Returns true when a row was inserted.
 */
export async function backfillSupportTicket(ticket: {
  conversationId: number;
  organizationId: string;
  openedByUserId: string;
  propertyId: string | null;
  category: string;
  title: string;
  status: SupportTicketStatus;
  createdAt: Date;
}): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `INSERT INTO support_tickets (
       organization_id, property_id, opened_by_user_id, chatwoot_conversation_id,
       category, title, status, last_activity_at, created_at
     )
     SELECT $1::text,
            (SELECT p.id FROM properties p WHERE p.id::text = $2::text AND p.organization_id = $1::text),
            $3::text, $4, $5, $6, $7, $8::timestamptz, $8::timestamptz
      WHERE EXISTS (
        SELECT 1 FROM "member" m WHERE m."organizationId" = $1::text AND m."userId" = $3::text
      )
     ON CONFLICT (chatwoot_conversation_id) DO NOTHING
     RETURNING id`,
    [
      ticket.organizationId,
      ticket.propertyId,
      ticket.openedByUserId,
      ticket.conversationId,
      ticket.category,
      ticket.title,
      ticket.status,
      ticket.createdAt,
    ],
  );
  return rows.length > 0;
}

/**
 * Support conversations, guests' and hosts', are kept for this many years
 * after their last message, then deleted from Chatwoot by the support bot
 * (apps/support-bot, POST /cron/support-conversation-retention) together with
 * our own copies below. The Privacy notice for hosts states the number;
 * apps/business/lib/legal/host-privacy.test.ts checks it.
 */
export const SUPPORT_CONVERSATION_RETENTION_YEARS = 2;

type RetentionQuery = <T>(text: string, values?: unknown[]) => Promise<T[]>;

/** Delete the ticket rows (and read state) of conversations deleted in Chatwoot. */
export async function forgetSupportConversations(
  conversationIds: number[],
  deps: { query?: RetentionQuery } = {},
): Promise<number> {
  if (conversationIds.length === 0) return 0;
  const rows = await (deps.query ?? query)<{ id: string }>(
    `DELETE FROM support_tickets WHERE chatwoot_conversation_id = ANY($1::bigint[]) RETURNING id`,
    [conversationIds],
  );
  return rows.length;
}

/**
 * Delete ticket rows with no activity for SUPPORT_CONVERSATION_RETENTION_YEARS,
 * whatever Chatwoot answered: the title and last-message preview are a copy
 * of the conversation and go with it.
 */
export async function purgeStaleSupportTickets(deps: { query?: RetentionQuery } = {}): Promise<number> {
  const rows = await (deps.query ?? query)<{ id: string }>(
    `DELETE FROM support_tickets
      WHERE last_activity_at < now() - make_interval(years => $1)
      RETURNING id`,
    [SUPPORT_CONVERSATION_RETENTION_YEARS],
  );
  return rows.length;
}

/**
 * Forget the link from a host account to a Chatwoot contact deleted for
 * retention. The next ticket creates a new contact.
 */
export async function forgetSupportContacts(
  chatwootContactIds: number[],
  deps: { query?: RetentionQuery } = {},
): Promise<number> {
  if (chatwootContactIds.length === 0) return 0;
  const rows = await (deps.query ?? query)<{ user_id: string }>(
    `DELETE FROM support_contacts WHERE chatwoot_contact_id = ANY($1::bigint[]) RETURNING user_id`,
    [chatwootContactIds],
  );
  return rows.length;
}

// ── Drafts: a conversation made before the first message ──────────────────

/** Custom attributes as written to a Chatwoot conversation. */
export type SupportDraftAttributes = Record<string, string>;

export type SupportTicketDraft = {
  organization_id: string;
  conversation_id: number;
  attributes: SupportDraftAttributes;
  created_at: Date;
};

/** How long an unused draft conversation is kept before it's resolved. */
export const SUPPORT_DRAFT_MAX_AGE_MS = 30 * 60 * 1000;

export async function getSupportTicketDraft(userId: string, deps: { query?: RetentionQuery } = {}): Promise<SupportTicketDraft | null> {
  const run = deps.query ?? query;
  const rows = await run<SupportTicketDraft>(
    `SELECT organization_id, chatwoot_conversation_id::int AS conversation_id, attributes, created_at
       FROM support_ticket_drafts WHERE user_id = $1`,
    [userId],
  );
  return rows[0] ?? null;
}

/** Store (or replace) the user's draft conversation. */
export async function saveSupportTicketDraft(
  userId: string,
  draft: { organizationId: string; conversationId: number; attributes: SupportDraftAttributes },
  deps: { query?: RetentionQuery } = {},
): Promise<void> {
  const run = deps.query ?? query;
  await run(
    `INSERT INTO support_ticket_drafts (user_id, organization_id, chatwoot_conversation_id, attributes)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (user_id) DO UPDATE
       SET organization_id = EXCLUDED.organization_id,
           chatwoot_conversation_id = EXCLUDED.chatwoot_conversation_id,
           attributes = EXCLUDED.attributes,
           created_at = now(),
           updating_until = NULL`,
    [userId, draft.organizationId, draft.conversationId, JSON.stringify(draft.attributes)],
  );
}

/**
 * Claim the draft for a change of its Chatwoot attributes, for `leaseMs` at
 * most, returning the attributes on it now; null when it's gone (Send took
 * it) or another change holds it. Send leaves a claimed draft alone;
 * updateSupportTicketDraftAttributes or dropSupportTicketDraft ends the claim.
 */
export async function claimSupportTicketDraft(
  userId: string,
  conversationId: number,
  leaseMs: number,
  deps: { query?: RetentionQuery } = {},
): Promise<SupportDraftAttributes | null> {
  const run = deps.query ?? query;
  const rows = await run<{ attributes: SupportDraftAttributes }>(
    `UPDATE support_ticket_drafts
        SET updating_until = now() + $3::int * interval '1 millisecond'
      WHERE user_id = $1 AND chatwoot_conversation_id = $2
        AND (updating_until IS NULL OR updating_until < now())
      RETURNING attributes`,
    [userId, conversationId, leaseMs],
  );
  return rows[0]?.attributes ?? null;
}

/**
 * Record the attributes now on the draft's conversation and end the claim.
 * Also restarts its 30 minutes: the host is still busy with it.
 */
export async function updateSupportTicketDraftAttributes(
  userId: string,
  conversationId: number,
  attributes: SupportDraftAttributes,
  deps: { query?: RetentionQuery } = {},
): Promise<void> {
  const run = deps.query ?? query;
  await run(
    `UPDATE support_ticket_drafts SET attributes = $3::jsonb, created_at = now(), updating_until = NULL
      WHERE user_id = $1 AND chatwoot_conversation_id = $2`,
    [userId, conversationId, JSON.stringify(attributes)],
  );
}

/**
 * Take the user's draft for this org, if it's still fresh and no change of
 * its attributes is under way: deleted in the same statement, so two sends
 * can never share one conversation.
 */
export async function takeSupportTicketDraft(
  userId: string,
  organizationId: string,
  now: Date = new Date(),
  deps: { query?: RetentionQuery } = {},
): Promise<SupportTicketDraft | null> {
  const run = deps.query ?? query;
  const rows = await run<SupportTicketDraft>(
    `DELETE FROM support_ticket_drafts
      WHERE user_id = $1 AND organization_id = $2
        AND created_at > $3::timestamptz
        AND (updating_until IS NULL OR updating_until < now())
      RETURNING organization_id, chatwoot_conversation_id::int AS conversation_id, attributes, created_at`,
    [userId, organizationId, new Date(now.getTime() - SUPPORT_DRAFT_MAX_AGE_MS)],
  );
  return rows[0] ?? null;
}

/** Remove a draft that's no longer wanted, returning its conversation id. */
export async function dropSupportTicketDraft(userId: string, deps: { query?: RetentionQuery } = {}): Promise<number | null> {
  const run = deps.query ?? query;
  const rows = await run<{ conversation_id: number }>(
    `DELETE FROM support_ticket_drafts WHERE user_id = $1
      RETURNING chatwoot_conversation_id::int AS conversation_id`,
    [userId],
  );
  return rows[0]?.conversation_id ?? null;
}

/** Drafts unused for longer than SUPPORT_DRAFT_MAX_AGE_MS, oldest first. Nothing is removed. */
export async function staleSupportTicketDrafts(
  now: Date = new Date(),
  deps: { query?: RetentionQuery } = {},
): Promise<{ conversationId: number; createdAt: Date }[]> {
  const run = deps.query ?? query;
  const rows = await run<{ conversation_id: number; created_at: Date }>(
    `SELECT chatwoot_conversation_id::int AS conversation_id, created_at
       FROM support_ticket_drafts WHERE created_at <= $1::timestamptz
      ORDER BY created_at`,
    [new Date(now.getTime() - SUPPORT_DRAFT_MAX_AGE_MS)],
  );
  return rows.map((row) => ({ conversationId: row.conversation_id, createdAt: new Date(row.created_at) }));
}

/**
 * Forget drafts whose conversation is closed. Only while still unused: one
 * the host picked up again in the meantime (its clock restarted) stays.
 */
export async function forgetSupportTicketDrafts(conversationIds: number[], now: Date = new Date(), deps: { query?: RetentionQuery } = {}): Promise<number> {
  const run = deps.query ?? query;
  if (conversationIds.length === 0) return 0;
  const rows = await run<{ conversation_id: number }>(
    `DELETE FROM support_ticket_drafts
      WHERE chatwoot_conversation_id = ANY($1::bigint[]) AND created_at <= $2::timestamptz
      RETURNING chatwoot_conversation_id::int AS conversation_id`,
    [conversationIds, new Date(now.getTime() - SUPPORT_DRAFT_MAX_AGE_MS)],
  );
  return rows.length;
}

/**
 * Replace a ticket's title (the support bot's, written from the first
 * message). False when the ticket row isn't there (yet).
 */
export async function setSupportTicketTitle(conversationId: number, title: string): Promise<boolean> {
  const rows = await query<{ id: string }>(
    `UPDATE support_tickets SET title = $2, updated_at = now()
      WHERE chatwoot_conversation_id = $1
      RETURNING id`,
    [conversationId, title],
  );
  return rows.length > 0;
}
