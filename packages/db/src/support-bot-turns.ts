import { systemQuery } from "./index";

/**
 * support_bot_turns (0063): one row per message the support bot takes on.
 * The rate limits count these rows, the daily budget sums their tokens, and
 * they are the bot's usage record. No message content is ever stored here.
 */

export type SupportBotAudience = "guest" | "host";

export type SupportBotOutcome =
  | "reply"
  /** Answered with a fixed card, e.g. payouts are in Stripe (0066). */
  | "redirected"
  | "escalated"
  | "rate_limited"
  | "over_budget"
  | "disabled"
  | "taken_over"
  /** The host wrote again before it was sent: that message's turn answers both (0083). */
  | "superseded";

/** Record that the bot took a message on. A repeated event id is a no-op. */
export async function recordSupportBotTurn(t: {
  eventId: string;
  conversationId: number;
  contactId: number | null;
  audience: SupportBotAudience;
}): Promise<void> {
  await systemQuery(
    `INSERT INTO support_bot_turns (event_id, conversation_id, contact_id, audience)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (event_id) DO NOTHING`,
    [t.eventId, t.conversationId, t.contactId, t.audience],
  );
}

/**
 * Whether one of these messages has a turn that answered it, or still will. A
 * message over its limit has none, and one still open after ten minutes broke.
 * Exported for its database test.
 */
export const TURN_ANSWERS_SQL = `SELECT 1 FROM support_bot_turns
  WHERE event_id = ANY($1::text[])
    AND (outcome IN ('reply', 'redirected', 'escalated')
         OR (finished_at IS NULL AND received_at > now() - interval '10 minutes'))
  LIMIT 1`;
export async function supportBotTurnAnswers(eventIds: string[]): Promise<boolean> {
  return eventIds.length > 0 && (await systemQuery(TURN_ANSWERS_SQL, [eventIds])).length > 0;
}

/** Take back a turn that never got its task, so nothing waits for it. A redelivery records it again. */
export async function forgetSupportBotTurn(eventId: string): Promise<void> {
  await systemQuery(`DELETE FROM support_bot_turns WHERE event_id = $1 AND finished_at IS NULL`, [eventId]);
}

/** Messages in this conversation received in the last `windowMs`, this one included. */
export async function countSupportBotTurnsInConversation(conversationId: number, windowMs: number): Promise<number> {
  const rows = await systemQuery<{ n: number }>(
    `SELECT count(*)::int AS n FROM support_bot_turns
      WHERE conversation_id = $1 AND received_at > now() - make_interval(secs => $2)`,
    [conversationId, windowMs / 1000],
  );
  return rows[0]?.n ?? 0;
}

/** Messages from this Chatwoot contact, in any conversation, in the last `windowMs`. */
export async function countSupportBotTurnsByContact(contactId: number, windowMs: number): Promise<number> {
  const rows = await systemQuery<{ n: number }>(
    `SELECT count(*)::int AS n FROM support_bot_turns
      WHERE contact_id = $1 AND received_at > now() - make_interval(secs => $2)`,
    [contactId, windowMs / 1000],
  );
  return rows[0]?.n ?? 0;
}

/** Tokens (prompt + completion) this conversation's turns used in the last `windowMs`. */
export async function supportBotTokensInConversation(conversationId: number, windowMs: number): Promise<number> {
  const rows = await systemQuery<{ n: string | number | null }>(
    `SELECT COALESCE(sum(prompt_tokens + completion_tokens), 0)::bigint AS n
       FROM support_bot_turns
      WHERE conversation_id = $1 AND received_at > now() - make_interval(secs => $2)`,
    [conversationId, windowMs / 1000],
  );
  return Number(rows[0]?.n ?? 0);
}

/** Tokens (prompt + completion) all turns used since `since`. */
export async function supportBotTokensSince(since: Date): Promise<number> {
  const rows = await systemQuery<{ n: string | number | null }>(
    `SELECT COALESCE(sum(prompt_tokens + completion_tokens), 0)::bigint AS n
       FROM support_bot_turns WHERE received_at >= $1`,
    [since.toISOString()],
  );
  return Number(rows[0]?.n ?? 0);
}

/** Exported for its database test. */
export const FINISH_TURN_SQL = `UPDATE support_bot_turns
    SET outcome = $2, model_calls = $3, prompt_tokens = $4, completion_tokens = $5,
        tool_calls = $6, latency_ms = $7, cached_prompt_tokens = $8, model = $9,
        handoff_reason = $10, help_searches = $11, help_search_misses = $12, model_ref = $13,
        tools_used = $14, question_kinds = $15, reply_tries = $16, rejected_checks = $17,
        finished_at = now()
  WHERE event_id = $1 AND finished_at IS NULL`;

/** Close a turn: how it ended and what it cost. Only the first close counts. */
export async function finishSupportBotTurn(
  eventId: string,
  f: {
    outcome: SupportBotOutcome;
    modelCalls: number;
    promptTokens: number;
    completionTokens: number;
    /** Of promptTokens, how many the provider served from its prompt cache (0064). */
    cachedPromptTokens?: number;
    /** The model that served the turn, as the provider names it; null when no model was called (0064). */
    model?: string | null;
    /** The hand-off code when the turn went to a person, else null (0066). No free text. */
    handoffReason?: string | null;
    /** search_help calls in the turn, and how many of them found nothing or failed (0066). */
    helpSearches?: number;
    helpSearchMisses?: number;
    /** The configured model that served it, `<provider>:<model id>` from AI_MODELS (0067). */
    modelRef?: string | null;
    toolCalls: number;
    /** The tools used, in order (0082): host turns only, see the migration. */
    toolsUsed?: string[];
    /** Host turns only (0084): the kinds of question, replies written, and the checks that sent one back. */
    questionKinds?: string[];
    replyTries?: number;
    rejectedChecks?: string[];
    latencyMs: number;
  },
): Promise<void> {
  await systemQuery(
    FINISH_TURN_SQL,
    [
      eventId,
      f.outcome,
      f.modelCalls,
      f.promptTokens,
      f.completionTokens,
      f.toolCalls,
      Math.round(f.latencyMs),
      f.cachedPromptTokens ?? 0,
      f.model ?? null,
      f.handoffReason ?? null,
      f.helpSearches ?? 0,
      f.helpSearchMisses ?? 0,
      f.modelRef ?? null,
      f.toolsUsed ?? [],
      f.questionKinds ?? [],
      f.replyTries ?? 0,
      f.rejectedChecks ?? [],
    ],
  );
}

/** The newest model_ref in a conversation. Exported for its database test. */
export const LAST_MODEL_REF_SQL = `SELECT model_ref FROM support_bot_turns
  WHERE conversation_id = $1 AND model_ref IS NOT NULL
  ORDER BY received_at DESC LIMIT 1`;

/**
 * The model this conversation is on: the configured model (`model_ref`) of
 * its latest turn that called one. Null for a new conversation. One
 * conversation stays on one model until that model fails.
 */
export async function lastSupportBotModelRef(conversationId: number): Promise<string | null> {
  const rows = await systemQuery<{ model_ref: string }>(LAST_MODEL_REF_SQL, [conversationId]);
  return rows[0]?.model_ref ?? null;
}

/**
 * How long the support bot keeps what it stores. The Privacy Policy states
 * these numbers literally; apps/web/lib/legal/documents.test.ts checks them.
 *
 * The context cache is the assistant's working copy of a conversation's
 * recent messages. The bot uses it for this long at most, and nothing needs it
 * after that. The conversation itself
 * stays in Chatwoot until SUPPORT_CONVERSATION_RETENTION_YEARS after its last
 * message (support-tickets.ts).
 */
export const SUPPORT_CONTEXT_RETENTION_HOURS = 24;

/** support_bot_turns rows (no message text) and the bot's webhook event ids. */
export const SUPPORT_BOT_RECORD_RETENTION_DAYS = 90;

/**
 * Delete what the support bot no longer needs. Run daily (apps/support-bot,
 * POST /cron/support-retention). Only the bot's own rows: processed_events is
 * shared with the Stripe ledger, so only the bot's event ids are touched there.
 */
export async function pruneSupportBotData(): Promise<{ contexts: number; turns: number; events: number }> {
  const contexts = await systemQuery<{ conversation_id: string }>(
    `DELETE FROM support_context_cache
      WHERE updated_at < now() - make_interval(hours => $1)
      RETURNING conversation_id`,
    [SUPPORT_CONTEXT_RETENTION_HOURS],
  );
  const turns = await systemQuery<{ event_id: string }>(
    `DELETE FROM support_bot_turns
      WHERE received_at < now() - make_interval(days => $1)
      RETURNING event_id`,
    [SUPPORT_BOT_RECORD_RETENTION_DAYS],
  );
  const events = await systemQuery<{ event_id: string }>(
    `DELETE FROM processed_events
      WHERE (event_id LIKE 'message_created:%' OR event_id LIKE 'support_message_created:%')
        AND processed_at < now() - make_interval(days => $1)
      RETURNING event_id`,
    [SUPPORT_BOT_RECORD_RETENTION_DAYS],
  );
  return { contexts: contexts.length, turns: turns.length, events: events.length };
}
