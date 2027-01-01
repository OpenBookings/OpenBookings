// First: Sentry has to be running before anything else is imported.
import './instrument'
import { Hono } from 'hono'
import {
  finishSupportBotTurn,
  findGuestEmailByUserId,
  forgetProcessedEvent,
  forgetSupportBotTurn,
  pruneSupportBotData,
  recordProcessedEvent,
  recordSupportBotTurn,
} from '@openbookings/db'
import { bearerAuthorized } from '@openbookings/messaging/cron-auth'
import { chatwootRetention } from './chatwoot/client'
import { messageEventId } from './event-id'
import { resolveGuestIdentity } from './chatwoot/identity'
import { verifyChatwootSignature } from './chatwoot/signature'
import { buildInfo } from './build-info'
import { assertRequiredEnv, env } from './env'
import { getKnowledge, refreshKnowledge } from './knowledge'
import { contactOverLimit } from './limits'
import { checkModels, checkRoyModels } from './model-check'
import { reportError, reportRequestError, sentryRequests, withTurn } from './observability'
import { processConversation } from './process'
import { purgeOldSupportConversations } from './retention'
import { sendSupportReplyNotification } from './support/notify'
import { handleSupportEvent, type SupportWebhookPayload } from './support/webhook'
import {
  enqueueProcessConversation,
  verifyTaskRequest,
  type ProcessConversationPayload,
  type SupportReplyNotifyPayload,
} from './tasks'
import { trace } from './trace'

// Only when this file is the entrypoint — importing it (tests) must not
// require the production env set.
if (import.meta.main) {
  assertRequiredEnv()
  // Read and index the docs and legal texts now: a missing source fails the
  // boot instead of leaving an assistant that knows nothing.
  await refreshKnowledge()
  const { guest, host } = getKnowledge()
  console.log('support knowledge: %d guest passages, %d host passages', guest.chunks.length, host.chunks.length)
  // Not awaited: the bot serves meanwhile. Not in dev, where every reload would call the models.
  if (process.env.NODE_ENV === 'production') {
    void checkModels(env.models)
    if (env.supportChatEnabled) void checkRoyModels(env.hostModels, env.hostCheckModels)
  }
}

const app = new Hono()

app.use('*', sentryRequests)
app.onError(reportRequestError)

// Read once: what is running doesn't change while it runs.
const BUILD_INFO = buildInfo()

/** What is running: version, commit and its date (src/build-info.ts). */
app.get('/', (c) => {
  return c.json(BUILD_INFO)
})

/**
 * Chatwoot webhook. Verifies the HMAC, dedupes by event id, applies the
 * per-contact limit, enqueues a QStash task and acks. No model call happens
 * on this path.
 */
app.post('/webhooks/chatwoot', async (c) => {
  const rawBody = await c.req.text()
  const signatureOk = verifyChatwootSignature(
    rawBody,
    c.req.header('X-Chatwoot-Signature'),
    c.req.header('X-Chatwoot-Timestamp'),
    env.chatwootWebhookSecret,
  )
  if (!signatureOk) {
    trace('webhook', 'signature rejected')
    return c.json({ error: 'invalid signature' }, 401)
  }
  trace('webhook', 'signature ok')

  let payload: {
    event?: string
    id?: number
    content?: string | null
    message_type?: string | number
    private?: boolean
    // `sender` on an incoming message is the contact; `conversation.meta.sender`
    // is the same contact and is the field present on some Chatwoot versions.
    sender?: { id?: number; email?: string | null; identifier?: string | null }
    inbox?: { id?: number }
    conversation?: {
      id?: number
      inbox_id?: number
      channel?: string
      status?: string
      custom_attributes?: Record<string, unknown> | null
      meta?: { sender?: { id?: number; email?: string | null; identifier?: string | null } }
    }
  }
  try {
    payload = JSON.parse(rawBody)
  } catch {
    trace('webhook', 'invalid json body')
    return c.json({ error: 'invalid json' }, 400)
  }

  // Only public incoming guest messages start a bot turn. Outgoing/private/
  // activity messages (including our own replies) are acked and dropped —
  // processing them would loop the bot on itself.
  const isIncoming = payload.message_type === 'incoming' || payload.message_type === 0
  const conversationId = payload.conversation?.id
  if (
    payload.event !== 'message_created' ||
    !isIncoming ||
    payload.private === true ||
    typeof payload.id !== 'number' ||
    typeof conversationId !== 'number' ||
    !payload.content?.trim()
  ) {
    trace('webhook', 'ignored', {
      event: payload.event,
      messageType: payload.message_type,
      private: payload.private,
    })
    return c.json({ ok: true, ignored: true })
  }

  // Only `pending` conversations are the assistant's. Once a person has it
  // (`open`, after a hand-off or when an agent picks it up) or it's snoozed or
  // resolved, the bot stays out, or the guest would get two answers. A payload
  // without a status (older Chatwoot) goes through; the task re-checks the
  // live status before it answers.
  const conversationStatus = payload.conversation?.status
  if (conversationStatus !== undefined && conversationStatus !== 'pending') {
    trace('webhook', 'ignored: conversation is not with the assistant', { status: conversationStatus })
    return c.json({ ok: true, ignored: true })
  }

  // Host tickets come from the Business support API inbox and get the host
  // agent; everything else is guest support. An API-channel conversation that
  // isn't the configured business inbox is dropped rather than guessed at: a
  // host's email must never reach the guest tools.
  const inboxId = payload.inbox?.id ?? payload.conversation?.inbox_id
  const businessInboxId = env.businessInboxId
  const isHostTicket = businessInboxId !== null && inboxId === businessInboxId
  if (!isHostTicket && payload.conversation?.channel === 'Channel::Api') {
    trace('webhook', 'ignored: API inbox is not the configured business inbox', { inboxId })
    return c.json({ ok: true, ignored: true })
  }
  if (isHostTicket && !(env.supportChatEnabled && env.supportAssistantEnabled)) {
    trace('webhook', 'ignored: host assistant is switched off')
    return c.json({ ok: true, ignored: true })
  }

  // Identity for the whole turn, fixed here from the signed webhook body. Every
  // booking lookup downstream is scoped to this address; an anonymous contact
  // (null) can reach no booking data at all.
  //
  // The contact's email is only a claim. In a verified inbox the signed
  // identifier is the guest's user id, and the email becomes that account's
  // own address from our database (see identity.ts). Unverified, the tools can
  // still answer about a booking the visitor names by its reference, but will
  // not list bookings by email.
  const { guestEmail, guestEmailVerified } = isHostTicket
    ? { guestEmail: null, guestEmailVerified: false }
    : await resolveGuestIdentity({
        claimedEmail:
          payload.sender?.email?.trim().toLowerCase() ||
          payload.conversation?.meta?.sender?.email?.trim().toLowerCase() ||
          null,
        inboxId,
        contactIdentifier: payload.sender?.identifier ?? payload.conversation?.meta?.sender?.identifier,
        verifiedInboxIds: env.verifiedGuestInboxIds,
        findGuestEmailByUserId,
      })

  const eventId = messageEventId(payload.id)
  trace('webhook', 'received', { eventId, conversationId, identified: guestEmail !== null, verified: guestEmailVerified })
  const firstDelivery = await recordProcessedEvent(eventId)
  if (!firstDelivery) {
    trace('webhook', 'duplicate delivery, dropping', { eventId })
    return c.json({ ok: true, duplicate: true })
  }

  // From here until the task is queued, a failure must not leave the event
  // marked as seen: Chatwoot's redelivery would be dropped as a duplicate and
  // the message never answered. Release it and fail, so a retry starts over.
  try {
    // Usage row and the per-contact limit (src/limits.ts). Over the limit, the
    // message is dropped here, before it costs a task or a model call.
    const rawContactId = payload.sender?.id ?? payload.conversation?.meta?.sender?.id
    const contactId = typeof rawContactId === 'number' && Number.isInteger(rawContactId) ? rawContactId : null
    await recordSupportBotTurn({ eventId, conversationId, contactId, audience: isHostTicket ? 'host' : 'guest' })
    if (await contactOverLimit(contactId)) {
      trace('webhook', 'dropped: contact over its message limit', { contactId })
      await finishSupportBotTurn(eventId, {
        outcome: 'rate_limited',
        modelCalls: 0,
        promptTokens: 0,
        completionTokens: 0,
        toolCalls: 0,
        latencyMs: 0,
      })
      return c.json({ ok: true, ignored: true })
    }

    const attrs = payload.conversation?.custom_attributes ?? {}
    const attr = (key: string) => (typeof attrs[key] === 'string' ? (attrs[key] as string) : null)
    await enqueueProcessConversation({
      eventId,
      conversationId,
      messageId: payload.id,
      content: payload.content,
      guestEmail,
      guestEmailVerified,
      ...(isHostTicket
        ? {
            audience: 'host' as const,
            // The contact identifier is the business user id; Chatwoot only
            // accepts it with our server's HMAC, so the chat can't forge it.
            hostUserId:
              payload.sender?.identifier?.trim() || payload.conversation?.meta?.sender?.identifier?.trim() || null,
            ticket: { category: attr('category'), linkedType: attr('linked_type'), linkedId: attr('linked_id'), about: attr('about') },
          }
        : {}),
    })
  } catch (err) {
    await Promise.all([forgetProcessedEvent(eventId), forgetSupportBotTurn(eventId)]).catch((e) => {
      console.error('Releasing event %s failed', eventId, e)
      reportError(e, { area: 'release-event', conversationId, eventId })
    })
    throw err
  }
  trace('webhook', 'enqueued', { eventId })
  return c.json({ ok: true })
})

/**
 * Business support webhook: a separate Chatwoot account webhook with its own
 * secret. Keeps support_tickets in step and schedules reply emails; it never
 * replies to anyone. Off unless SUPPORT_CHAT_ENABLED.
 */
app.post('/webhooks/business-support', async (c) => {
  if (!env.supportChatEnabled) return c.json({ ok: true, ignored: true })
  const rawBody = await c.req.text()
  const signatureOk = verifyChatwootSignature(
    rawBody,
    c.req.header('X-Chatwoot-Signature'),
    c.req.header('X-Chatwoot-Timestamp'),
    env.supportWebhookSecret,
  )
  if (!signatureOk) {
    trace('support', 'signature rejected')
    return c.json({ error: 'invalid signature' }, 401)
  }
  let payload: SupportWebhookPayload
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return c.json({ error: 'invalid json' }, 400)
  }
  const result = await handleSupportEvent(payload)
  return c.json({ ok: true, ...result })
})

/**
 * Task callbacks — the slow paths. Only callable by our queue (a QStash
 * signature). Non-2xx makes the queue retry; each handler is
 * idempotent, so retries never double-post or double-send.
 */
app.post('/tasks/process-conversation', async (c) => {
  const rawBody = await c.req.text()
  const authorized = await verifyTaskRequest({
    name: 'process-conversation',
    rawBody,
    headers: { upstashSignature: c.req.header('Upstash-Signature') },
  })
  if (!authorized) {
    trace('task', 'unauthorized request rejected')
    return c.json({ error: 'unauthorized' }, 403)
  }

  let payload: ProcessConversationPayload
  try {
    payload = JSON.parse(rawBody) as ProcessConversationPayload
  } catch {
    return c.json({ ok: false, error: 'malformed payload' })
  }
  if (
    typeof payload?.eventId !== 'string' ||
    typeof payload?.conversationId !== 'number' ||
    typeof payload?.content !== 'string'
  ) {
    trace('task', 'malformed payload, dropping')
    // Malformed task body will never become valid — 200 so the queue drops it.
    return c.json({ ok: false, error: 'malformed payload' })
  }

  trace('task', 'picked up', { eventId: payload.eventId, conversationId: payload.conversationId })
  const retried = Number(c.req.header('Upstash-Retried') ?? 0)
  await withTurn(
    {
      eventId: payload.eventId,
      conversationId: payload.conversationId,
      audience: payload.audience ?? 'guest',
      queuedAt: payload.queuedAt,
      retried: Number.isFinite(retried) ? retried : 0,
    },
    () => processConversation(payload),
  )
  trace('task', 'done', { eventId: payload.eventId })
  return c.json({ ok: true })
})

app.post('/tasks/support-reply-notify', async (c) => {
  const rawBody = await c.req.text()
  const authorized = await verifyTaskRequest({
    name: 'support-reply-notify',
    rawBody,
    headers: { upstashSignature: c.req.header('Upstash-Signature') },
  })
  if (!authorized) return c.json({ error: 'unauthorized' }, 403)

  let payload: SupportReplyNotifyPayload
  try {
    payload = JSON.parse(rawBody) as SupportReplyNotifyPayload
  } catch {
    return c.json({ ok: false, error: 'malformed payload' })
  }
  if (typeof payload?.conversationId !== 'number' || typeof payload?.messageAt !== 'string') {
    return c.json({ ok: false, error: 'malformed payload' })
  }
  await sendSupportReplyNotification(payload)
  return c.json({ ok: true })
})

/**
 * Data retention for what the bot stores itself: the conversation cache
 * after 24 hours, usage rows and webhook event ids after 90 days (the
 * Privacy Policy states both). Same pattern as the other retention jobs: a
 * daily POST with `Authorization: Bearer $CRON_SECRET`. No secret configured
 * means it refuses everyone.
 */
app.post('/cron/support-retention', async (c) => {
  if (!bearerAuthorized(c.req.raw, process.env.CRON_SECRET)) {
    return c.json({ error: 'unauthorized' }, 401)
  }
  const deleted = await pruneSupportBotData()
  trace('retention', 'pruned', deleted)
  return c.json({ ok: true, deleted })
})

/**
 * Support conversations, guests' and hosts', 2 years after their last
 * message (src/retention.ts), as the Privacy notice for hosts states. Deletes
 * in Chatwoot with an administrator's token (CHATWOOT_ADMIN_ACCESS_TOKEN):
 * without it the job answers 503, so a scheduler that alerts on failures
 * shows the promise isn't being kept. A failed deletion answers 500 after the
 * rest has run; it is tried again the next day.
 */
app.post('/cron/support-conversation-retention', async (c) => {
  if (!bearerAuthorized(c.req.raw, process.env.CRON_SECRET)) {
    return c.json({ error: 'unauthorized' }, 401)
  }
  if (!chatwootRetention.configured()) {
    return c.json({ ok: false, error: 'CHATWOOT_ADMIN_ACCESS_TOKEN is not set' }, 503)
  }
  const deleted = await purgeOldSupportConversations(new Date(), {
    reportError: (error) => reportError(error, { area: 'support-retention' }),
  })
  trace('retention', 'conversations', deleted)
  return c.json({ ok: deleted.failures === 0, deleted }, deleted.failures === 0 ? 200 : 500)
})

export default app
