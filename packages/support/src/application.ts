import { chatwootConfig } from "./config";
import { trace } from "./trace";
import { cardAttributes, cardText, type AssistantCard } from "./assistant-card";
import { handoffAttributes, handoffText, type HandoffReason } from "./handoff-reason";
import type { ChatwootMessage, ChatwootStatus } from "./types";

/**
 * Chatwoot Application API — the agent side, authenticated with the Agent
 * Bot's access token. Used by the support bot to reply and hand off, and by
 * the business app for the steps the Client API can't do (custom attributes,
 * hand-off). https://www.chatwoot.com/developers/api/
 *
 * Conversation ids here are Chatwoot display ids, which is what every
 * Chatwoot API and webhook payload calls `id`.
 */

function accountUrl(path: string): string {
  return `${chatwootConfig.baseUrl}/api/v1/accounts/${chatwootConfig.accountId}${path}`;
}

async function applicationFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const method = init?.method ?? "GET";
  trace("chatwoot", `→ ${method} ${path}`, init?.body ? { body: init.body } : undefined);
  const res = await fetch(accountUrl(path), {
    ...init,
    headers: {
      "Content-Type": "application/json",
      api_access_token: chatwootConfig.apiToken,
      ...init?.headers,
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    trace("chatwoot", `← ${res.status} ${method} ${path}`, { body: body.slice(0, 300) });
    throw new Error(`Chatwoot ${method} ${path} failed: ${res.status} ${body.slice(0, 300)}`);
  }
  trace("chatwoot", `← ${res.status} ${method} ${path}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

/** Fetch a conversation's messages, oldest first. */
export async function getConversationMessages(conversationId: number): Promise<ChatwootMessage[]> {
  const data = await applicationFetch<{ payload: ChatwootMessage[] }>(
    `/conversations/${conversationId}/messages`,
  );
  return data.payload ?? [];
}

/**
 * The conversation's current status. Agent Bot tokens may call conversation
 * show (verified on 4.18), so the bot can check, right before it posts, that
 * a person hasn't taken the conversation over while the model was working.
 */
export async function getConversationStatus(conversationId: number): Promise<ChatwootStatus | null> {
  const data = await applicationFetch<{ status?: string }>(`/conversations/${conversationId}`);
  const status = data.status;
  return status === "pending" || status === "open" || status === "snoozed" || status === "resolved" ? status : null;
}

/**
 * The conversation's `meta` (sender, assignee, team), as conversation show
 * returns it. The host panel reads who the ticket is assigned to from it.
 */
export async function getConversationMeta(conversationId: number): Promise<Record<string, unknown> | null> {
  const data = await applicationFetch<{ meta?: Record<string, unknown> }>(`/conversations/${conversationId}`);
  return data.meta ?? null;
}

/** Post a public (contact-visible) outgoing reply. */
export async function postReply(conversationId: number, content: string): Promise<void> {
  await applicationFetch(`/conversations/${conversationId}/messages`, {
    method: "POST",
    body: JSON.stringify({ content, message_type: "outgoing", private: false }),
  });
}

/**
 * The public hand-off line on a host ticket: the reason as a fixed code in
 * `content_attributes`, which the support panel draws as "Roy passed this on".
 */
export async function postHandoffMessage(conversationId: number, reason: HandoffReason): Promise<void> {
  await applicationFetch(`/conversations/${conversationId}/messages`, {
    method: "POST",
    body: JSON.stringify({
      content: handoffText(reason),
      message_type: "outgoing",
      private: false,
      content_attributes: handoffAttributes(reason),
    }),
  });
}

/**
 * A card message (`./assistant-card`): its fixed text, with its code in
 * `content_attributes` so the support panel draws it with its buttons.
 */
export async function postCardMessage(conversationId: number, card: AssistantCard): Promise<void> {
  await applicationFetch(`/conversations/${conversationId}/messages`, {
    method: "POST",
    body: JSON.stringify({
      content: cardText(card),
      message_type: "outgoing",
      private: false,
      content_attributes: cardAttributes(card),
    }),
  });
}

/** Post an internal note only agents can see. */
export async function postPrivateNote(conversationId: number, content: string): Promise<void> {
  await applicationFetch(`/conversations/${conversationId}/messages`, {
    method: "POST",
    body: JSON.stringify({ content, message_type: "outgoing", private: true }),
  });
}

/** Set the conversation status (e.g. pending → open on hand-off). */
export async function setConversationStatus(
  conversationId: number,
  status: ChatwootStatus,
): Promise<void> {
  await applicationFetch(`/conversations/${conversationId}/toggle_status`, {
    method: "POST",
    body: JSON.stringify({ status }),
  });
}

/** Show or clear the agent-side typing indicator on the contact's screen. */
export async function setTypingStatus(conversationId: number, on: boolean): Promise<void> {
  await applicationFetch(`/conversations/${conversationId}/toggle_typing_status`, {
    method: "POST",
    body: JSON.stringify({ typing_status: on ? "on" : "off" }),
  });
}

/**
 * Merge custom attributes into a conversation. Without `merge: true`
 * Chatwoot *replaces* the whole set (verified on 4.18). Each key must be
 * defined under Settings → Custom attributes (conversation) to show in the UI.
 */
export async function setConversationCustomAttributes(
  conversationId: number,
  customAttributes: Record<string, string | number | boolean | null>,
  options: { signal?: AbortSignal } = {},
): Promise<void> {
  await applicationFetch(`/conversations/${conversationId}/custom_attributes`, {
    method: "POST",
    body: JSON.stringify({ custom_attributes: customAttributes, merge: true }),
    signal: options.signal,
  });
}
