import { chatwootConfig } from "./config";
import { trace } from "./trace";

/**
 * Deleting old support conversations and contacts in Chatwoot (guests and
 * hosts alike: the whole account), for the support bot's retention job
 * (apps/support-bot, POST /cron/support-conversation-retention).
 *
 * Listing every conversation and deleting conversations and contacts are
 * administrator actions in Chatwoot (ConversationPolicy#destroy?,
 * ContactPolicy#destroy?), which the Agent Bot token may not do. So these
 * calls use CHATWOOT_ADMIN_ACCESS_TOKEN: the access token of an administrator
 * of the account, ideally a user kept for this job alone. Nothing else in
 * OpenBookings uses it.
 *
 * Chatwoot deletes a conversation in a background job: it can still be listed
 * for a moment after the DELETE has been accepted.
 */

function adminToken(): string {
  const token = process.env.CHATWOOT_ADMIN_ACCESS_TOKEN?.trim();
  if (!token) throw new Error("CHATWOOT_ADMIN_ACCESS_TOKEN is not set");
  return token;
}

async function adminFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = adminToken();
  const method = init?.method ?? "GET";
  const url = `${chatwootConfig.baseUrl}/api/v1/accounts/${chatwootConfig.accountId}${path}`;
  trace("chatwoot", `→ ${method} ${path} (admin)`);
  const res = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", api_access_token: token, ...init?.headers },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Chatwoot ${method} ${path} failed: ${res.status} ${body.slice(0, 300)}`);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : {}) as T;
}

/**
 * Chatwoot's date filters compare the day (`last_activity_at::date < day`),
 * so a record active on the cutoff day itself is kept until the next run.
 */
function inactiveSince(cutoff: Date) {
  return {
    payload: [
      {
        attribute_key: "last_activity_at",
        filter_operator: "is_less_than",
        values: [cutoff.toISOString().slice(0, 10)],
        query_operator: null,
      },
    ],
  };
}

type ConversationRow = { id: number; meta?: { sender?: { id?: number } } };

export const chatwootRetention = {
  /** Whether the administrator token is set. Without it nothing here can run. */
  configured(): boolean {
    return Boolean(process.env.CHATWOOT_ADMIN_ACCESS_TOKEN?.trim());
  },

  /** One page (25) of conversations with no activity since before `cutoff`'s day. */
  async inactiveConversations(cutoff: Date, page: number): Promise<{ id: number; contactId: number | null }[]> {
    const data = await adminFetch<{ payload?: ConversationRow[] }>(`/conversations/filter?page=${page}`, {
      method: "POST",
      body: JSON.stringify(inactiveSince(cutoff)),
    });
    return (data.payload ?? []).map((c) => ({ id: c.id, contactId: c.meta?.sender?.id ?? null }));
  },

  /** One page of contacts with no activity since before `cutoff`'s day. */
  async inactiveContacts(cutoff: Date, page: number): Promise<number[]> {
    const data = await adminFetch<{ payload?: { id: number }[] }>(`/contacts/filter?page=${page}`, {
      method: "POST",
      body: JSON.stringify(inactiveSince(cutoff)),
    });
    return (data.payload ?? []).map((c) => c.id);
  },

  /** Whether the contact still has any conversation. */
  async contactHasConversations(contactId: number): Promise<boolean> {
    const data = await adminFetch<{ payload?: unknown[] }>(`/contacts/${contactId}/conversations`);
    return (data.payload ?? []).length > 0;
  },

  /** Delete a conversation, its messages and attachments (by display id). */
  async deleteConversation(conversationId: number): Promise<void> {
    await adminFetch(`/conversations/${conversationId}`, { method: "DELETE" });
  },

  /** Delete a contact (name, email address, identifier). */
  async deleteContact(contactId: number): Promise<void> {
    await adminFetch(`/contacts/${contactId}`, { method: "DELETE" });
  },
};
