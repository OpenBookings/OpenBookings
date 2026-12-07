import {
  countSupportBotTurnsByContact,
  countSupportBotTurnsInConversation,
  supportBotTokensInConversation,
  supportBotTokensSince,
} from "@openbookings/db";

/**
 * Request limits for the support bot. Every message the bot takes on is a row
 * in support_bot_turns (0063); these checks count and sum those rows. Postgres
 * rather than Redis on purpose: support traffic is low, the row is written
 * anyway for usage, and a Redis would be one more vendor holding chat metadata.
 *
 * Four layers, cheapest first:
 *
 *  1. Per contact, at the webhook: a flood from one Chatwoot contact across
 *     conversations is dropped silently, before a task or a model call exists.
 *     Silent because replying is what a flood wants.
 *  2. Per conversation, in the task: a conversation going faster than a person
 *     types is handed to the support team once. After that the conversation is
 *     `open`, so the webhook ignores it: one note for the team, not fifty.
 *  3. Per conversation, tokens over 24 hours: a conversation slow enough to
 *     pass layer 2 but long or heavy enough to cost a lot (big messages, many
 *     lookups) is handed to the team before it eats a real share of the day.
 *     A rolling window, not a lifetime cap: when a person hands the
 *     conversation back to the assistant later, it isn't bounced straight back.
 *  4. A daily token budget over everything: once spent, every new message goes
 *     to a person until midnight UTC. A real guest still gets a person; only
 *     the spending stops.
 *
 * A new contact per cleared cookie gets around layer 1, which is why layer 3
 * exists.
 */

/** One contact, all conversations. Generous: a real guest never gets near it. */
export const CONTACT_LIMIT = { messages: 40, windowMs: 60 * 60 * 1000 } as const;

/** One conversation. A guest splitting a question over several messages stays well under. */
export const CONVERSATION_LIMIT = { messages: 12, windowMs: 10 * 60 * 1000 } as const;

/**
 * Tokens one conversation may use in 24 hours: about 3% of the default daily
 * budget. A long real conversation (some twenty questions with lookups) stays
 * under it.
 */
export const CONVERSATION_TOKEN_LIMIT = { tokens: 150_000, windowMs: 24 * 60 * 60 * 1000 } as const;

/** Midnight UTC of `now`'s day: when the daily budget starts over. */
export function budgetDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Whether this contact is over its limit. Contacts without an id aren't limited here. */
export async function contactOverLimit(contactId: number | null): Promise<boolean> {
  if (contactId === null) return false;
  return (await countSupportBotTurnsByContact(contactId, CONTACT_LIMIT.windowMs)) > CONTACT_LIMIT.messages;
}

/** Why this turn may not use the model, or null when it may. */
export async function turnBlockedBy(
  conversationId: number,
  budget: number,
  now: Date = new Date(),
): Promise<{ outcome: "rate_limited" | "over_budget"; reason: string } | null> {
  const recent = await countSupportBotTurnsInConversation(conversationId, CONVERSATION_LIMIT.windowMs);
  if (recent > CONVERSATION_LIMIT.messages) {
    return {
      outcome: "rate_limited",
      reason: `More than ${CONVERSATION_LIMIT.messages} messages in ${CONVERSATION_LIMIT.windowMs / 60_000} minutes; the assistant stopped answering this conversation.`,
    };
  }
  const spent = await supportBotTokensInConversation(conversationId, CONVERSATION_TOKEN_LIMIT.windowMs);
  if (spent >= CONVERSATION_TOKEN_LIMIT.tokens) {
    return {
      outcome: "over_budget",
      reason: `This conversation used ${spent} tokens in 24 hours, over its limit of ${CONVERSATION_TOKEN_LIMIT.tokens}; the assistant stopped answering it.`,
    };
  }
  const used = await supportBotTokensSince(budgetDayStart(now));
  if (used >= budget) {
    return {
      outcome: "over_budget",
      reason: `The assistant's daily token budget (${budget}) is spent; it is handing every conversation to the team until midnight UTC.`,
    };
  }
  return null;
}
