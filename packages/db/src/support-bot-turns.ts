import { query } from "./index";

/**
 * support_bot_turns (0063): one row per message the support bot takes on.
 * The rate limits count these rows, the daily budget sums their tokens, and
 * they are the bot's usage record. No message content is ever stored here.
 */

export type SupportBotAudience = "guest" | "host";

export type SupportBotOutcome =
  | "reply"
  | "escalated"
  | "rate_limited"
  | "over_budget"
  | "disabled"
  | "taken_over";

/** Record that the bot took a message on. A repeated event id is a no-op. */
export async function recordSupportBotTurn(t: {
  eventId: string;
  conversationId: number;
  contactId: number | null;
  audience: SupportBotAudience;
}): Promise<void> {
  await query(
    `INSERT INTO support_bot_turns (event_id, conversation_id, contact_id, audience)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (event_id) DO NOTHING`,
    [t.eventId, t.conversationId, t.contactId, t.audience],
  );
}

/** Messages in this conversation received in the last `windowMs`, this one included. */
export async function countSupportBotTurnsInConversation(conversationId: number, windowMs: number): Promise<number> {
  const rows = await query<{ n: number }>(
    `SELECT count(*)::int AS n FROM support_bot_turns
      WHERE conversation_id = $1 AND received_at > now() - make_interval(secs => $2)`,
    [conversationId, windowMs / 1000],
  );
  return rows[0]?.n ?? 0;
}

/** Messages from this Chatwoot contact, in any conversation, in the last `windowMs`. */
export async function countSupportBotTurnsByContact(contactId: number, windowMs: number): Promise<number> {
  const rows = await query<{ n: number }>(
    `SELECT count(*)::int AS n FROM support_bot_turns
      WHERE contact_id = $1 AND received_at > now() - make_interval(secs => $2)`,
    [contactId, windowMs / 1000],
  );
  return rows[0]?.n ?? 0;
}

/** Tokens (prompt + completion) all turns used since `since`. */
export async function supportBotTokensSince(since: Date): Promise<number> {
  const rows = await query<{ n: string | number | null }>(
    `SELECT COALESCE(sum(prompt_tokens + completion_tokens), 0)::bigint AS n
       FROM support_bot_turns WHERE received_at >= $1`,
    [since.toISOString()],
  );
  return Number(rows[0]?.n ?? 0);
}

/** Close a turn: how it ended and what it cost. Only the first close counts. */
export async function finishSupportBotTurn(
  eventId: string,
  f: {
    outcome: SupportBotOutcome;
    modelCalls: number;
    promptTokens: number;
    completionTokens: number;
    toolCalls: number;
    latencyMs: number;
  },
): Promise<void> {
  await query(
    `UPDATE support_bot_turns
        SET outcome = $2, model_calls = $3, prompt_tokens = $4, completion_tokens = $5,
            tool_calls = $6, latency_ms = $7, finished_at = now()
      WHERE event_id = $1 AND finished_at IS NULL`,
    [eventId, f.outcome, f.modelCalls, f.promptTokens, f.completionTokens, f.toolCalls, Math.round(f.latencyMs)],
  );
}
