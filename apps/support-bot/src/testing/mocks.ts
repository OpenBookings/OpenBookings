import { mock } from "bun:test";
import type { CachedTurn, SupportReservation } from "@openbookings/db";
import type { PaymentSummary } from "@openbookings/stripe";
import type { ChatwootMessage } from "@openbookings/support";
import type { ChatFn, ChatResponse } from "../agent/loop";
import { READ_PROMPT, type Reading } from "../host/room/reading";
import { CHECK_PROMPT, type Verdict } from "../host/room/second-reader";

/**
 * Shared test doubles for `@openbookings/db`, the Stripe payment lookup and the
 * Chatwoot client.
 *
 * `mock.module` is process-global and `bun test` runs every file in one
 * process, so each test file registering its own partial mock would clobber
 * the others (whichever ran last would win, and imports of the names it
 * omitted would fail to resolve). Registering the full surface exactly once,
 * here, keeps the doubles consistent no matter which files run together.
 *
 * Import this module before importing the code under test, and call
 * `resetMocks()` in `beforeEach`.
 */

/** The second reader's answer, for tests: everything right, but for what `wrong` says. */
export const verdict = (wrong: Partial<Verdict> = {}): ChatResponse => ({
  content: null,
  toolCalls: [{ id: "check", function: { name: "give_verdict", arguments: { room_fits: true, agrees_with_colleague: true, supported: true, all_answered: true, ...wrong } } }],
});
const APPROVED = verdict();

/**
 * A host turn first asks the model what the message asks. This answers that
 * with `reading` (by default a how-to question that needs no lookup), approves
 * every reply as the second reader, and gives every other call to `chat`.
 */
export function readsFirst<T extends ChatFn>(chat: T, questions: Partial<Reading["questions"][number]>[] = [{}], language = "en"): T {
  const wrapped: ChatFn = async (messages) =>
    messages[0]?.content === READ_PROMPT
      ? {
          content: null,
          toolCalls: [{ id: "read", function: { name: "note_questions", arguments: { language, questions: questions.map((q) => ({ question: "How?", kind: "how_to", ...q })) } } }],
        }
      : messages[0]?.content === CHECK_PROMPT
        ? APPROVED
        : chat(messages);
  return Object.assign(wrapped, chat);
}

export type ChatwootCall =
  | { kind: "reply"; conversationId: number; content: string }
  | { kind: "note"; conversationId: number; content: string }
  | { kind: "status"; conversationId: number; status: string }
  | { kind: "incoming"; conversationId: number; content: string }
  | { kind: "handoff"; conversationId: number; content: string }
  | { kind: "card"; conversationId: number; content: string };

/** The fields a test actually varies; the rest of the row is filled in. */
export type FakeReservation = { bookingId: string; guestEmail: string | null; termsVersion?: string };

/** In-memory stand-in for the processed_events table. */
export const processedEvents = new Map<string, { repliedAt: boolean }>();
/** In-memory stand-in for support_bot_turns, in insertion order. */
export type FakeTurn = {
  eventId: string;
  conversationId: number;
  contactId: number | null;
  audience: string;
  receivedAt: number;
  outcome: string | null;
  promptTokens: number;
  completionTokens: number;
  modelCalls: number;
  toolCalls: number;
  cachedPromptTokens?: number;
  model?: string | null;
  handoffReason?: string | null;
  helpSearches?: number;
  helpSearchMisses?: number;
  modelRef?: string | null;
  toolsUsed?: string[];
};
export const botTurns: FakeTurn[] = [];
/** Times pruneSupportBotData ran. */
export const pruneCalls: number[] = [];
/**
 * The Chatwoot side of the conversation-retention job: whether the admin
 * token is set, what the filters return (page 1 only) and what was deleted.
 */
export const chatwootRetentionState = {
  configured: true,
  conversations: [] as { id: number; contactId: number | null }[],
  contacts: [] as number[],
  deleted: [] as string[],
  forgotten: [] as string[],
};
/** In-memory stand-in for support_context_cache. */
export const contextCache = new Map<number, CachedTurn[]>();
/** What Chatwoot has of a host ticket, by conversation id; an Error makes the read fail. Unset: the host has no contact. */
export const hostMessages = new Map<number, ChatwootMessage[] | Error>();
/** In-memory stand-in for the bookings a reservation lookup can reach, by reference. */
export const reservations = new Map<string, FakeReservation>();
/**
 * In-memory stand-in for the guest rows findGuestEmailByUserId can reach:
 * user id -> account email. Only private (guest) accounts with a verified
 * email belong here; anything else the real query does not return.
 */
export const guestUsers = new Map<string, string>();
/** Every write the pipeline made to Chatwoot, in order. */
export const chatwootCalls: ChatwootCall[] = [];
/**
 * Live Chatwoot status per conversation, as getConversationStatus reads it.
 * Unset means `pending` (with the assistant); an Error makes the call throw.
 */
export const conversationStatuses = new Map<number, "pending" | "open" | "snoozed" | "resolved" | Error>();
/** Typing indicator toggles, kept apart so call-order assertions above stay readable. */
export const typingCalls: Array<{ conversationId: number; on: boolean }> = [];
/** Attributes the bot put on a conversation. */
export const attributeCalls: Array<Record<string, unknown>> = [];

/** Raw SQL the code under test ran through `query`, with a scripted result per call. */
export const sqlCalls: Array<{ text: string; values: unknown[] }> = [];
export const sqlResults: unknown[][] = [];

/** In-memory support_tickets keyed by conversation id (the webhook's view). */
export type FakeTicket = {
  id: string;
  organization_id: string;
  opened_by_user_id: string | null;
  status: string;
  last_message_at?: Date | null;
  last_message_sender?: string | null;
  last_message_preview?: string | null;
  handed_off_at?: Date | null;
  resolved_at?: Date | null;
  title?: string;
};
export const supportTickets = new Map<number, FakeTicket>();
/** Rows the backfill was asked to insert. */
export const backfills: unknown[] = [];
/** What claimSupportReplyNotification returns next (null = nothing to send). */
const replyClaims: Array<{ ticket_id: string; conversation_id: number; email: string; name: string | null } | null> = [];

/** What the fake payment lookup returns; null is "no such payment". */
export const stripePayment: { summary: PaymentSummary | null } = { summary: null };

mock.module("@openbookings/stripe", () => ({
  getPaymentSummary: async () => stripePayment.summary,
}));

export function resetMocks(): void {
  stripePayment.summary = null;
  processedEvents.clear();
  contextCache.clear();
  hostMessages.clear();
  reservations.clear();
  guestUsers.clear();
  chatwootCalls.length = 0;
  typingCalls.length = 0;
  attributeCalls.length = 0;
  conversationStatuses.clear();
  botTurns.length = 0;
  pruneCalls.length = 0;
  chatwootRetentionState.configured = true;
  chatwootRetentionState.conversations = [];
  chatwootRetentionState.contacts = [];
  chatwootRetentionState.deleted = [];
  chatwootRetentionState.forgotten = [];
  sqlCalls.length = 0;
  sqlResults.length = 0;
  supportTickets.clear();
  backfills.length = 0;
  replyClaims.length = 0;
  nextIncomingId = 9000;
}

/** Expand a fixture into the full row shape the tools destructure. */
function reservationRow(fake: FakeReservation): SupportReservation {
  return {
    booking_id: fake.bookingId,
    status: "confirmed",
    check_in_date: "2026-09-01",
    check_out_date: "2026-09-03",
    check_in_time: "15:00:00",
    check_out_time: "11:00:00",
    timezone: "Europe/Amsterdam",
    confirmed_at: "2026-08-01T00:00:00+00:00",
    // Money as the tools read it and the database stores it: cents.
    total_cents: 20700,
    rooms_total_cents: 19050,
    tourist_tax_cents: 1650,
    currency: "eur",
    stripe_payment_intent_id: "pi_test",
    stripe_account_id: "acct_test",
    cancellation_reason: null,
    cancelled_at: null,
    created_at: "2026-08-01T00:00:00.000Z",
    terms_version: fake.termsVersion ?? null,
    host_agreement_version: null,
    guest_email: fake.guestEmail,
    property_name: "Test Villa",
    property_city: "Amsterdam",
    property_country: "NL",
    rooms: [
      {
        room_name: "Suite",
        rate_plan_name: "Standard",
        cancellation_tier: "standard",
        check_in_at: "2026-09-01T13:00:00+00:00",
        full_refund_until: "2026-08-27T13:00:00+00:00",
        cancelled_at: null,
        adults: 2,
        children: 0,
        total_nights: 2,
        stay_total_cents: 19050,
        pay_at_property_cents: 2000,
      },
    ],
  };
}

mock.module("@openbookings/db", () => ({
  // The real SQL fragment: host lookups interpolate it into their statement.
  ROOM_POLICY_JSON: "'cancellation_tier', 'standard'",
  BOOKING_CENTS_COLUMNS: "b.total_cents AS total_cents",
  ROOM_CENTS_JSON: "'stay_total_cents', 0",
  // Host lookups (src/host/queries.ts) go through raw SQL; tests script the
  // rows and assert the scoping in the statement text.
  query: async (text: string, values: unknown[] = []) => {
    sqlCalls.push({ text, values });
    return sqlResults.shift() ?? [];
  },
  // The booking lifecycle's pool (readBookingState): scripted like `query`.
  getPool: () => ({
    query: async (text: string, values: unknown[] = []) => {
      sqlCalls.push({ text, values });
      return { rows: sqlResults.shift() ?? [] };
    },
  }),
  withTransaction: async () => {
    throw new Error("The bot never writes to a booking");
  },
  // Imported by @openbookings/authz at load; the bot only uses its SQL helpers.
  queryOne: async (text: string, values: unknown[] = []) => {
    sqlCalls.push({ text, values });
    return (sqlResults.shift() ?? [])[0] ?? null;
  },

  // support_tickets surface used by the support webhook.
  supportPreview: (content: string | null | undefined) => {
    const line = (content ?? "").replace(/\s+/g, " ").trim();
    return line || null;
  },
  isSupportTicketStatus: (v: unknown) =>
    typeof v === "string" && ["pending", "open", "snoozed", "resolved"].includes(v),
  findSupportTicketByConversation: async (conversationId: number) => supportTickets.get(conversationId) ?? null,
  SUPPORT_BACKFILL_TITLE: "Support request",
  setSupportTicketTitle: async (conversationId: number, title: string) => {
    const ticket = supportTickets.get(conversationId);
    if (!ticket) return false;
    ticket.title = title;
    return true;
  },
  backfillSupportTicket: async (row: unknown) => {
    backfills.push(row);
    return true;
  },
  applySupportTicketStatus: async (conversationId: number, status: string, at: Date) => {
    const t = supportTickets.get(conversationId);
    if (!t) return false;
    if ((status === "open" || status === "snoozed") && t.status === "pending" && !t.handed_off_at) t.handed_off_at = at;
    if (status === "resolved") t.resolved_at = at;
    t.status = status;
    return true;
  },
  recordSupportTicketMessage: async (
    conversationId: number,
    m: { at: Date; content: string | null; sender: string },
  ) => {
    const t = supportTickets.get(conversationId);
    if (!t) return null;
    if (t.last_message_at && t.last_message_at > m.at) return null;
    t.last_message_at = m.at;
    t.last_message_sender = m.sender;
    t.last_message_preview = m.content;
    return { id: t.id, opened_by_user_id: t.opened_by_user_id };
  },
  claimSupportReplyNotification: async () => replyClaims.shift() ?? null,

  // Imported by @openbookings/mailing/tracking (via notify.ts); tests inject `track`, so these never run.
  latestAnalyticsConsent: async () => null,
  userIdByEmail: async () => null,

  // Mirrors INSERT ... ON CONFLICT DO NOTHING RETURNING: true only for the
  // insert that actually won the race.
  recordProcessedEvent: async (eventId: string) => {
    if (processedEvents.has(eventId)) return false;
    processedEvents.set(eventId, { repliedAt: false });
    return true;
  },
  forgetProcessedEvent: async (eventId: string) => {
    if (processedEvents.get(eventId)?.repliedAt === false) processedEvents.delete(eventId);
  },
  hasRepliedToEvent: async (eventId: string) => processedEvents.get(eventId)?.repliedAt === true,
  markEventReplied: async (eventId: string) => {
    processedEvents.set(eventId, { repliedAt: true });
  },

  recordSupportBotTurn: async (t: { eventId: string; conversationId: number; contactId: number | null; audience: string }) => {
    if (botTurns.some((r) => r.eventId === t.eventId)) return;
    botTurns.push({ ...t, receivedAt: Date.now(), outcome: null, promptTokens: 0, completionTokens: 0, modelCalls: 0, toolCalls: 0 });
  },
  supportBotTurnAnswers: async (eventIds: string[]) =>
    botTurns.some((r) => eventIds.includes(r.eventId) && (r.outcome === null || ["reply", "redirected", "escalated"].includes(r.outcome))),
  forgetSupportBotTurn: async (eventId: string) => {
    const at = botTurns.findIndex((r) => r.eventId === eventId && r.outcome === null);
    if (at !== -1) botTurns.splice(at, 1);
  },
  countSupportBotTurnsInConversation: async (conversationId: number, windowMs: number) =>
    botTurns.filter((r) => r.conversationId === conversationId && r.receivedAt > Date.now() - windowMs).length,
  countSupportBotTurnsByContact: async (contactId: number, windowMs: number) =>
    botTurns.filter((r) => r.contactId === contactId && r.receivedAt > Date.now() - windowMs).length,
  supportBotTokensInConversation: async (conversationId: number, windowMs: number) =>
    botTurns
      .filter((r) => r.conversationId === conversationId && r.receivedAt > Date.now() - windowMs)
      .reduce((sum, r) => sum + r.promptTokens + r.completionTokens, 0),
  supportBotTokensSince: async (since: Date) =>
    botTurns
      .filter((r) => r.receivedAt >= since.getTime())
      .reduce((sum, r) => sum + r.promptTokens + r.completionTokens, 0),
  finishSupportBotTurn: async (
    eventId: string,
    f: {
      outcome: string;
      promptTokens: number;
      completionTokens: number;
      modelCalls: number;
      toolCalls: number;
      cachedPromptTokens?: number;
      model?: string | null;
      handoffReason?: string | null;
      helpSearches?: number;
      helpSearchMisses?: number;
      modelRef?: string | null;
      toolsUsed?: string[];
    },
  ) => {
    const row = botTurns.find((r) => r.eventId === eventId);
    if (!row || row.outcome !== null) return;
    Object.assign(row, f);
  },

  lastSupportBotModelRef: async (conversationId: number) =>
    botTurns.findLast((r) => r.conversationId === conversationId && r.modelRef)?.modelRef ?? null,
  SUPPORT_CONVERSATION_RETENTION_YEARS: 2,
  forgetSupportConversations: async (ids: number[]) => {
    chatwootRetentionState.forgotten.push(...ids.map((id) => `ticket ${id}`));
    return ids.length;
  },
  forgetSupportContacts: async (ids: number[]) => {
    chatwootRetentionState.forgotten.push(...ids.map((id) => `contact ${id}`));
    return ids.length;
  },
  purgeStaleSupportTickets: async () => 0,
  pruneSupportBotData: async () => {
    pruneCalls.push(Date.now());
    return { contexts: 1, turns: 2, events: 3 };
  },

  SUPPORT_CONTEXT_RETENTION_HOURS: 24,
  getSupportContact: async (userId: string) =>
    hostMessages.size > 0 ? { user_id: userId, chatwoot_contact_id: 1, source_id: `src-${userId}`, pubsub_token: "pub" } : null,
  getConversationCache: async (conversationId: number) => contextCache.get(conversationId) ?? null,
  setConversationCache: async (conversationId: number, turns: CachedTurn[]) => {
    contextCache.set(conversationId, turns);
  },

  // Imported by agent/tools.ts at module load. These mirror the SQL contract
  // the real queries have: reference lookup is *unscoped* (it can return any
  // guest's booking — authorization is the tool layer's job, and these doubles
  // must not paper over that), email lookup is scoped and case-insensitive.
  findReservationByReference: async (bookingReference: string) => {
    const fake = reservations.get(bookingReference.trim());
    return fake ? reservationRow(fake) : null;
  },
  findGuestEmailByUserId: async (userId: string) => guestUsers.get(userId) ?? null,
  findReservationsByGuestEmail: async (guestEmail: string) => {
    const wanted = guestEmail.trim().toLowerCase();
    return [...reservations.values()]
      .filter((r) => r.guestEmail?.trim().toLowerCase() === wanted)
      .map(reservationRow);
  },
}));

/** Ids Chatwoot hands back for created guest messages — distinctive on sight. */
let nextIncomingId = 9000;

mock.module("../chatwoot/client", () => ({
  chatwootRetention: {
    configured: () => chatwootRetentionState.configured,
    inactiveConversations: async (_cutoff: Date, page: number) =>
      page === 1 ? chatwootRetentionState.conversations : [],
    inactiveContacts: async (_cutoff: Date, page: number) => (page === 1 ? chatwootRetentionState.contacts : []),
    contactHasConversations: async () => false,
    deleteConversation: async (id: number) => {
      chatwootRetentionState.deleted.push(`conversation ${id}`);
    },
    deleteContact: async (id: number) => {
      chatwootRetentionState.deleted.push(`contact ${id}`);
    },
  },
  getConversationMessages: async () => [],
  listContactMessages: async (_sourceId: string, conversationId: number) => {
    const messages = hostMessages.get(conversationId) ?? [];
    if (messages instanceof Error) throw messages;
    return messages;
  },
  getConversationStatus: async (conversationId: number) => {
    const status = conversationStatuses.get(conversationId) ?? "pending";
    if (status instanceof Error) throw status;
    return status;
  },
  // Only the dev console calls this; the bot never posts as the guest.
  postIncomingMessage: async (conversationId: number, content: string) => {
    chatwootCalls.push({ kind: "incoming", conversationId, content });
    return { id: ++nextIncomingId, content, message_type: 0, private: false, created_at: 0 };
  },
  postReply: async (conversationId: number, content: string) => {
    chatwootCalls.push({ kind: "reply", conversationId, content });
  },
  postCardMessage: async (conversationId: number, card: string) => {
    chatwootCalls.push({ kind: "card", conversationId, content: card });
  },
  postPrivateNote: async (conversationId: number, content: string) => {
    chatwootCalls.push({ kind: "note", conversationId, content });
  },
  setConversationStatus: async (conversationId: number, status: string) => {
    chatwootCalls.push({ kind: "status", conversationId, status });
  },
  // Same two writes as the real @openbookings/support implementation.
  handOffToHuman: async (conversationId: number, note: string, hostReason?: string) => {
    chatwootCalls.push({ kind: "note", conversationId, content: note });
    chatwootCalls.push({ kind: "status", conversationId, status: "open" });
    if (hostReason) chatwootCalls.push({ kind: "handoff", conversationId, content: hostReason });
  },
  setTypingStatus: async (conversationId: number, on: boolean) => {
    typingCalls.push({ conversationId, on });
  },
  setConversationCustomAttributes: async (_conversationId: number, attributes: Record<string, unknown>) => {
    attributeCalls.push(attributes);
  },
}));
