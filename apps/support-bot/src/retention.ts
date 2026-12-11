import {
  SUPPORT_CONVERSATION_RETENTION_YEARS,
  forgetSupportContacts,
  forgetSupportConversations,
  purgeStaleSupportTickets,
} from '@openbookings/db'
import { chatwootRetention } from './chatwoot/client'

/**
 * Support conversations are kept for SUPPORT_CONVERSATION_RETENTION_YEARS
 * after their last message, guests' and hosts' alike, as the Privacy notice
 * for hosts states. This deletes them in Chatwoot, where they live, and our
 * own copies with them:
 *
 *  1. Conversations with no activity since the cutoff: deleted in Chatwoot
 *     (messages and attachments go with them), and their support_tickets rows
 *     here. Chatwoot deletes in a background job, so every candidate is
 *     listed first and then deleted.
 *  2. Contacts with no activity since the cutoff and no conversation left:
 *     deleted in Chatwoot (name, email address), and a host account's link to
 *     the contact here. Conversations deleted in step 1 are usually still
 *     being deleted at that point; their contacts go on the next day's run.
 *  3. Ticket rows here whose last activity is older than the cutoff, whatever
 *     Chatwoot said.
 *
 * At most MAX_PAGES pages (25 each) of each kind per run: a backlog is worked
 * off over the following days. A call that fails is counted and skipped; it
 * is tried again on the next run.
 */
export const MAX_PAGES = 20

export type ConversationRetentionResult = {
  conversations: number
  contacts: number
  tickets: number
  failures: number
}

type Deps = {
  chatwoot: Pick<
    typeof chatwootRetention,
    'inactiveConversations' | 'inactiveContacts' | 'contactHasConversations' | 'deleteConversation' | 'deleteContact'
  >
  forgetSupportConversations: (ids: number[]) => Promise<number>
  forgetSupportContacts: (ids: number[]) => Promise<number>
  purgeStaleSupportTickets: () => Promise<number>
  reportError: (error: unknown) => void
}

const defaultDeps: Deps = {
  chatwoot: chatwootRetention,
  forgetSupportConversations: (ids) => forgetSupportConversations(ids),
  forgetSupportContacts: (ids) => forgetSupportContacts(ids),
  purgeStaleSupportTickets: () => purgeStaleSupportTickets(),
  reportError: (error) => console.error('[support-retention]', error instanceof Error ? error.message : error),
}

/** The moment before which a conversation's last activity makes it due. */
export function conversationCutoff(now: Date): Date {
  const cutoff = new Date(now)
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - SUPPORT_CONVERSATION_RETENTION_YEARS)
  return cutoff
}

async function listAll<T>(page: (n: number) => Promise<T[]>, key: (item: T) => number): Promise<T[]> {
  const seen = new Map<number, T>()
  for (let n = 1; n <= MAX_PAGES; n++) {
    const items = await page(n)
    if (items.length === 0) break
    for (const item of items) seen.set(key(item), item)
  }
  return [...seen.values()]
}

export async function purgeOldSupportConversations(
  now: Date = new Date(),
  overrides: Partial<Deps> = {},
): Promise<ConversationRetentionResult> {
  const deps = { ...defaultDeps, ...overrides }
  const cutoff = conversationCutoff(now)
  let failures = 0

  const due = await listAll((n) => deps.chatwoot.inactiveConversations(cutoff, n), (c) => c.id)
  const deletedConversations: number[] = []
  for (const conversation of due) {
    try {
      await deps.chatwoot.deleteConversation(conversation.id)
      deletedConversations.push(conversation.id)
    } catch (error) {
      failures++
      deps.reportError(error)
    }
  }
  const forgotten = await deps.forgetSupportConversations(deletedConversations)

  const idleContacts = await listAll((n) => deps.chatwoot.inactiveContacts(cutoff, n), (id) => id)
  const deletedContacts: number[] = []
  for (const contactId of idleContacts) {
    try {
      if (await deps.chatwoot.contactHasConversations(contactId)) continue
      await deps.chatwoot.deleteContact(contactId)
      deletedContacts.push(contactId)
    } catch (error) {
      failures++
      deps.reportError(error)
    }
  }
  await deps.forgetSupportContacts(deletedContacts)

  const stale = await deps.purgeStaleSupportTickets()

  return {
    conversations: deletedConversations.length,
    contacts: deletedContacts.length,
    tickets: forgotten + stale,
    failures,
  }
}
