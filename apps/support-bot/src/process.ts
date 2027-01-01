import { withGuestAiNotice } from "./ai-notice";
import {
  finishSupportBotTurn,
  findSupportTicketByConversation,
  getConversationCache,
  getSupportContact,
  hasRepliedToEvent,
  lastSupportBotModelRef,
  markEventReplied,
  setConversationCache,
  supportBotTurnAnswers,
  SUPPORT_CONTEXT_RETENTION_HOURS,
  type CachedTurn,
} from "@openbookings/db";
import type { PaymentSummary } from "@openbookings/stripe";
import {
  getConversationMessages,
  getConversationStatus,
  handOffToHuman,
  listContactMessages,
  postCardMessage,
  postReply,
  setTypingStatus,
} from "./chatwoot/client";
import { cardText } from "@openbookings/support/assistant-card";
import { env } from "./env";
import { messageTriggersEscalation, paymentTriggersEscalation } from "./escalation";
import {
  AgentLoopError,
  GUEST_AGENT,
  modelChat,
  promptCacheKey,
  runTurn,
  type AgentProfile,
  type AgentOutcome,
  type ChatFn,
  type LoopUsage,
  type ToolCallLogEntry,
} from "./agent/loop";
import { messageEventId } from "./event-id";
import { turnBlockedBy } from "./limits";
import { unsupportedAmount } from "./reply-check";
import type { SupportBotOutcome } from "@openbookings/db";
import type { TicketAbout } from "@openbookings/support/about";
import type { HandoffReason } from "@openbookings/support/handoff-reason";
import { bookingReference } from "@openbookings/db/booking-reference";
import { escalationNote, ticketAbout } from "./escalation-note";
import { reportError, turnFinished } from "./observability";
import { handoffMessage } from "./handoff-message";
import { hostTicketNote, SUPPORT_TEAM_MARKER, todayNote } from "./host/prompt";
import { findHostBooking } from "./host/queries";
import { HOST_AGENT, HOST_TOOLS } from "./host/tools";
import { stepReporter } from "./host/step-reporter";
import { answerHost, ROY_CALL_LIMITS, type HostOutcome, type RoyModel } from "./host/room/answer";
import { readToolSchemas } from "./host/room/reading";
import { CHECK_THINKING, checkToolSchemas } from "./host/room/second-reader";
import { getKnowledge, refreshKnowledge } from "./knowledge";
import { nameTicket, titleModel, type TitleModel } from "./host/title";
import type { ProcessConversationPayload } from "./tasks";
import { trace } from "./trace";

/**
 * What the ticket is about, with a link to the admin console only for a booking this host can open: the ticket's
 * attributes can be the host's own. A failed lookup costs the link, never the hand-off.
 */
async function linkedItem({ conversationId, hostUserId, ticket }: ProcessConversationPayload): Promise<TicketAbout | null> {
  const named = ticketAbout(ticket);
  if (!env.adminAppUrl || !hostUserId?.trim() || ticket?.linkedType !== "booking" || !ticket.linkedId) return named;
  try {
    const organizationId = (await findSupportTicketByConversation(conversationId))?.organization_id ?? null;
    const match = await findHostBooking(hostUserId.trim(), organizationId, ticket.linkedId);
    if (match.kind !== "found") return named;
    const { booking_id, property_name } = match.booking;
    return { text: `${bookingReference(booking_id)} · ${property_name}`, url: `${env.adminAppUrl}/bookings/${booking_id}` };
  } catch (err) {
    reportError(err, { area: "handoff-link", conversationId });
    return named;
  }
}

/** Cached context is used until it is due for deletion. */
const CONTEXT_CACHE_TTL_MS = SUPPORT_CONTEXT_RETENTION_HOURS * 60 * 60 * 1000;

/** How many prior turns to feed the model. */
const MAX_CONTEXT_TURNS = 20;

/**
 * Longest message the model is shown, per turn. The business app caps host
 * messages at the same length; the guest widget has no cap of its own, so
 * without this one a single pasted wall of text is paid for on every model
 * call of every later turn. Rule checks still read the full message.
 */
export const MAX_MESSAGE_CHARS = 2_000;

function capTurn(turn: CachedTurn): CachedTurn {
  if (turn.content.length <= MAX_MESSAGE_CHARS) return turn;
  return { ...turn, content: `${turn.content.slice(0, MAX_MESSAGE_CHARS)} [message shortened]` };
}

/**
 * How the help search did in one turn: calls made, and how many found
 * nothing or failed. Many misses before a `cant_answer` hand-off point at the search
 * (wording), not at the docs (a missing page).
 */
export function helpSearchCounts(toolLog: ToolCallLogEntry[]): { searches: number; misses: number } {
  const searches = toolLog.filter((e) => e.name === "search_help");
  const misses = searches.filter((e) => (e.result as { found?: unknown } | null)?.found !== true);
  return { searches: searches.length, misses: misses.length };
}

/**
 * Whether the conversation is still the assistant's. A person who picks it up
 * in Chatwoot moves it out of `pending`; from then on the bot must stay quiet,
 * or the guest gets two answers. Fails open: an unreadable status is no
 * reason to leave a guest without an answer.
 */
async function stillWithAssistant(conversationId: number): Promise<boolean> {
  try {
    const status = await getConversationStatus(conversationId);
    return status === null || status === "pending";
  } catch (err) {
    trace("process", "status check failed, answering anyway", { err: String(err).slice(0, 120) });
    return true;
  }
}

/**
 * Map Chatwoot history to model turns: public incoming ↔ user, public
 * outgoing ↔ assistant. Agent Bot tokens may not list messages (Chatwoot
 * 4.18 allows bots only a few endpoints), so a refused read starts from the
 * current message; the context cache carries the conversation from there.
 */
async function fetchTurnsFromChatwoot(conversationId: number): Promise<CachedTurn[]> {
  let messages: Awaited<ReturnType<typeof getConversationMessages>>;
  try {
    messages = await getConversationMessages(conversationId);
  } catch (err) {
    trace("process", "history unavailable, starting from this message", { err: String(err).slice(0, 120) });
    return [];
  }
  return messages
    .filter((m) => !m.private && m.content && (m.message_type === 0 || m.message_type === 1))
    .map((m): CachedTurn => ({
      role: m.message_type === 0 ? "user" : "assistant",
      content: m.content!,
    }));
}

/** What the host, the assistant and the support team wrote in a ticket. Null when Chatwoot can't be read. */
async function ticketMessages(payload: ProcessConversationPayload) {
  const { conversationId, hostUserId, eventId } = payload;
  try {
    const contact = hostUserId ? await getSupportContact(hostUserId) : null;
    if (!contact) return null;
    const messages = await listContactMessages(contact.source_id, conversationId);
    return messages.filter((m) => m.content && !m.private && (m.message_type === 0 || m.message_type === 1));
  } catch (err) {
    console.error("Reading the messages of conversation %d failed", conversationId, String(err).slice(0, 120));
    reportError(err, { area: "history", conversationId, eventId });
    return null;
  }
}
type TicketMessages = Awaited<ReturnType<typeof ticketMessages>>;

/**
 * The host wrote again after `messageId`, and that message's turn answers everything: this one stops. A message
 * that got no turn (over the host's limit, or its task never started) answers nothing.
 */
const wroteAgain = (messages: TicketMessages, messageId: number) =>
  supportBotTurnAnswers((messages ?? []).filter((m) => m.message_type === 0 && m.id > messageId).map((m) => messageEventId(m.id)));

/**
 * A host ticket's conversation up to the message being answered (left out
 * here), whenever it was. Null when it can't be read; the cache then stands
 * in, which holds only what the assistant itself saw in the last day.
 */
function hostHistory(messages: TicketMessages, messageId: number): CachedTurn[] | null {
  return (
    messages
      // Replies stay, whenever they came.
      ?.filter((m) => m.message_type === 1 || m.id < messageId)
      .map((m): CachedTurn => {
        if (m.message_type === 0) return { role: "user", content: m.content! };
        const byPerson = m.sender?.type === "user";
        return { role: "assistant", content: byPerson ? `${SUPPORT_TEAM_MARKER} ${m.content}` : m.content! };
      }) ?? null
  );
}

/** The marker is for the model to read. In a reply it would pass the assistant off as a person. */
function withoutTeamMarker(outcome: AgentOutcome): AgentOutcome {
  const clean = (text: string) => text.replaceAll(SUPPORT_TEAM_MARKER, "").trim();
  if (outcome.kind === "reply") return { ...outcome, text: clean(outcome.text) };
  return outcome.reply ? { ...outcome, reply: clean(outcome.reply) } : outcome;
}

/**
 * The async side of the pipeline, invoked by the task queue. Safe to retry: the
 * replied_at guard makes re-runs of an already-replied event no-ops, so
 * retries never post a duplicate guest-facing reply.
 */
export async function processConversation(
  payload: ProcessConversationPayload,
  /** `chat`: every model call of the turn answers through it (tests). `title`: the ticket-title call (tests). */
  deps: { chat?: ChatFn; title?: TitleModel } = {},
): Promise<void> {
  const { eventId, conversationId, content } = payload;
  // The one place the guest's identity enters the agent. It comes from the
  // Chatwoot contact via the HMAC-verified webhook, never from message text,
  // so no amount of prompt injection can widen what the tools will read.
  // Host tickets never carry a guest identity, whatever the payload says.
  const guestEmail =
    payload.audience === "host" ? null : payload.guestEmail?.trim().toLowerCase() || null;

  trace("process", "start", { eventId, conversationId, identified: guestEmail !== null });

  if (await hasRepliedToEvent(eventId)) {
    trace("process", "already replied, skipping (retry no-op)", { eventId });
    return;
  }

  const isHost = payload.audience === "host";
  const startedAt = Date.now();
  /** The ticket-title call of a host's first message, run beside the turn. */
  let naming: Promise<LoopUsage | null> = Promise.resolve(null);
  /** How a host answer came about: for the usage row (codes only) and the note. */
  let record: HostOutcome | null = null;

  /**
   * Close the turn's usage row (support_bot_turns). Best effort: bookkeeping
   * must never cost the guest their answer. A hand-off records its code, so
   * the team can see which rule sends the most conversations their way.
   */
  const finish = async (
    outcome: SupportBotOutcome,
    usage?: LoopUsage,
    toolLog: ToolCallLogEntry[] = [],
    handoffReason: HandoffReason | null = null,
  ) => {
    // The title call's tokens count towards the turn (and the daily budget).
    const titleUsage = await naming;
    if (titleUsage) {
      const base = usage ?? { modelCalls: 0, promptTokens: 0, completionTokens: 0 };
      usage = {
        ...base,
        modelCalls: base.modelCalls + titleUsage.modelCalls,
        promptTokens: base.promptTokens + titleUsage.promptTokens,
        completionTokens: base.completionTokens + titleUsage.completionTokens,
      };
    }
    const searches = helpSearchCounts(toolLog);
    // Sentry first: if the usage row below fails (as when a migration had
    // not run), the turn is still on record there.
    turnFinished({
      eventId,
      conversationId,
      outcome,
      model: usage?.modelRef ?? usage?.model ?? null,
      modelCalls: usage?.modelCalls ?? 0,
      toolCalls: toolLog.length,
      latencyMs: Date.now() - startedAt,
    });
    await finishSupportBotTurn(eventId, {
      outcome,
      modelCalls: usage?.modelCalls ?? 0,
      promptTokens: usage?.promptTokens ?? 0,
      completionTokens: usage?.completionTokens ?? 0,
      cachedPromptTokens: usage?.cachedTokens ?? 0,
      model: usage?.model ?? null,
      modelRef: usage?.modelRef ?? null,
      handoffReason,
      helpSearches: searches.searches,
      helpSearchMisses: searches.misses,
      toolCalls: toolLog.length,
      // The model can call a tool that doesn't exist, and that name is its own text: only ours are kept.
      toolsUsed: isHost ? toolLog.map((e) => e.name).filter((name) => Object.hasOwn(HOST_TOOLS, name)) : [],
      questionKinds: record?.questionKinds,
      replyTries: record?.tries,
      rejectedChecks: record?.rejectedBy,
      latencyMs: Date.now() - startedAt,
    }).catch((err) => {
      console.error("Recording usage for %s failed", eventId, err);
      reportError(err, { area: "usage", conversationId, eventId });
    });
  };

  /**
   * Hand off to a person: the internal note and status first (that is what
   * puts the conversation in the team's queue), then a public line so a guest
   * knows they were heard. Returns that line, if one was posted, for the cache.
   *
   * A host gets the hand-off line with its reason `code` instead (the support
   * panel draws it as "Roy passed this on"); `reason` stays in the note.
   */
  const escalate = async (
    reason: string,
    code: HandoffReason,
    toolLog: ToolCallLogEntry[],
    guestTexts: string[],
    heldBack?: string,
    sent?: string,
  ) => {
    trace("process", "escalating", { conversationId, reason, code, toolCalls: toolLog.length });
    await handOffToHuman(conversationId, escalationNote({ reason, toolLog, about: await linkedItem(payload), sent, heldBack, host: record }), isHost ? code : undefined);
    let notice: string | null = null;
    if (!isHost) {
      notice = handoffMessage(guestTexts);
      // Best effort: the hand-off itself already happened, and a retry would
      // post the note a second time.
      await postReply(conversationId, notice).catch((err) => {
        notice = null;
        console.error("Hand-off notice to conversation %d failed", conversationId, err);
        reportError(err, { area: "handoff-notice", conversationId, eventId });
      });
    }
    await markEventReplied(eventId);
    return notice;
  };

  // A person may already have the conversation (an agent picked it up after
  // the webhook fired). Then the bot writes nothing at all, hand-offs
  // included: a hand-off would reopen a conversation the person resolved.
  if (!(await stillWithAssistant(conversationId))) {
    trace("process", "a person has taken over, staying quiet", { conversationId });
    await markEventReplied(eventId);
    await finish("taken_over");
    return;
  }

  await refreshKnowledge();

  // Rule-driven safety net #1: dispute/chargeback language in the incoming
  // message escalates before the model is ever called.
  const preCheckReason = messageTriggersEscalation(content);
  if (preCheckReason) {
    trace("process", "pre-check escalation triggered", { reason: preCheckReason });
    await escalate(preCheckReason, "dispute", [], [content]);
    await finish("escalated", undefined, [], "dispute");
    return;
  }

  // A host ticket is read back from Chatwoot each time, so the assistant also
  // knows what a colleague told the host. Guests' conversations can't be (see
  // fetchTurnsFromChatwoot), so those run on the cache.
  const messages = isHost ? await ticketMessages(payload) : null;
  if (await wroteAgain(messages, payload.messageId)) {
    trace("process", "the host wrote again, leaving it to that message's turn", { conversationId });
    await markEventReplied(eventId);
    await finish("superseded");
    return;
  }
  const history = hostHistory(messages, payload.messageId);
  const cached = history ? null : await getConversationCache(conversationId, CONTEXT_CACHE_TTL_MS);
  let turns = history ?? cached ?? (await fetchTurnsFromChatwoot(conversationId));
  trace("process", "context loaded", {
    source: cached ? "cache" : "chatwoot",
    turns: turns.length,
  });
  // The triggering message postdates the cache (and may race the history
  // fetch) — make sure it's the final user turn exactly once.
  if (turns.at(-1)?.role !== "user" || turns.at(-1)?.content !== content) {
    turns = [...turns, { role: "user", content }];
  }
  turns = turns.slice(-MAX_CONTEXT_TURNS).map(capTurn);
  // Newest first: the language of the latest messages is the one to answer in.
  const guestTexts = turns.filter((t) => t.role === "user").map((t) => t.content).reverse();

  /** Hand off before any model call (switched off, rate limit, budget). */
  const handOffEarly = async (outcome: SupportBotOutcome, reason: string) => {
    const notice = await escalate(reason, "unavailable", [], guestTexts);
    await setConversationCache(conversationId, notice ? [...turns, { role: "assistant", content: notice }] : turns);
    await finish(outcome, undefined, [], "unavailable");
  };

  // The guest kill switch. Host tickets have their own (SUPPORT_ASSISTANT_ENABLED,
  // checked at the webhook).
  if (!isHost && !env.guestAssistantEnabled) {
    await handOffEarly("disabled", "The guest assistant is switched off (GUEST_ASSISTANT_ENABLED=false).");
    return;
  }

  const blocked = await turnBlockedBy(conversationId, env.dailyTokenBudget);
  if (blocked) {
    trace("process", "limit reached, handing off", { conversationId, outcome: blocked.outcome });
    if (blocked.outcome === "over_budget") console.error("Support bot daily token budget spent: %s", blocked.reason);
    await handOffEarly(blocked.outcome, blocked.reason);
    return;
  }

  // Rule-driven safety net #2: a payment lookup revealing a dispute, or for a
  // guest a large refund, forces escalation regardless of what the model would
  // do. A host asking about a refund they made gets an answer.
  const onToolResult = (toolName: string, result: unknown) => {
    if (toolName !== "get_payment_status") return null;
    const summary = result as Partial<PaymentSummary>;
    if (typeof summary?.status !== "string" || typeof summary.amount !== "number") return null;
    return paymentTriggersEscalation(summary as PaymentSummary, isHost ? Infinity : env.refundEscalationThresholdEur);
  };

  // The model this conversation is on. Read before the typing indicator goes
  // on: a database error throws, so the queue retries, as below.
  const preferred = await lastSupportBotModelRef(conversationId);

  // A host's first message also names the ticket, so the support panel lists
  // what it is about. Beside the turn, never in its way: it can't fail it.
  // First: nobody answered yet (the host may have sent two in a row), and no earlier turn reached a
  // model (the history can be unavailable to the bot; the turn record isn't).
  const firstMessage = turns.every((t) => t.role === "user") && preferred === null;
  // Tests that inject `chat` and no `title` make no title call.
  const title = deps.title ?? (deps.chat ? null : (message: string) => titleModel(env.models, null)(message));
  if (isHost && firstMessage && title) {
    naming = nameTicket(conversationId, turns.map((t) => t.content).join("\n\n"), { model: title });
  }

  // The contact sees what Roy is doing (host), or that he types (guest), while
  // the model works. Best effort: a failed indicator must never cost the reply.
  const showStep = stepReporter(conversationId);
  if (isHost) await showStep("read");
  await setTypingStatus(conversationId, true).catch((err) =>
    trace("process", "typing on failed", { err: String(err) }),
  );
  // The ticket's organization is a server-side record (never chat content).
  // No ticket row means no org, and the host booking tools then find nothing.
  const organizationId = isHost
    ? ((await findSupportTicketByConversation(conversationId))?.organization_id ?? null)
    : null;
  // One conversation, one model: the turn goes to the model the last turn
  // used, and to the next configured one only when that one fails.
  const cacheKey = promptCacheKey(conversationId);
  const modelsFor = <Ctx>(profile: AgentProfile<Ctx>) =>
    deps.chat
      ? [{ ref: "injected", chat: deps.chat }]
      : env.models.map((m) => ({ ref: m.ref, chat: modelChat(m.model, profile, { cacheKey }) }));
  // A host turn has its own steps (src/host/room), each with its own kind of call.
  const hostModels = (): RoyModel[] =>
    deps.chat
      ? [{ ref: "injected", read: deps.chat, write: deps.chat }]
      : env.hostModels.map((m) => ({
          ref: m.ref,
          read: modelChat(m.model, { toolSchemas: readToolSchemas }, { cacheKey: `${cacheKey}-read`, mustCall: true, limits: ROY_CALL_LIMITS }),
          write: modelChat(m.model, HOST_AGENT, { cacheKey, limits: ROY_CALL_LIMITS }),
        }));
  const checkers = () =>
    deps.chat
      ? [{ ref: "injected", chat: deps.chat }]
      : env.hostCheckModels.map((m) => ({
          ref: m.ref,
          chat: modelChat(m.model, { toolSchemas: checkToolSchemas }, { cacheKey: `${cacheKey}-check`, mustCall: true, limits: ROY_CALL_LIMITS, thinking: CHECK_THINKING }),
        }));
  let outcome: AgentOutcome;
  try {
    outcome =
      payload.audience === "host"
        ? (record = await answerHost({
            turns,
            models: hostModels(),
            checkers: checkers(),
            preferred,
            profile: HOST_AGENT,
            // Identity comes from the HMAC-verified contact, never the chat.
            toolContext: (language) => ({ hostUserId: payload.hostUserId?.trim() || null, organizationId, language }),
            contents: getKnowledge().host,
            linkedBooking: payload.ticket?.linkedType === "booking" ? payload.ticket.linkedId : null,
            onError: (err) => reportError(err, { area: "host-reading", conversationId, eventId }),
            contextNote: [todayNote(new Date()), payload.ticket && hostTicketNote(payload.ticket)].filter(Boolean).join("\n\n"),
            onToolResult,
            onStep: (step) => void showStep(step),
          }))
        : await runTurn({
            turns,
            models: modelsFor(GUEST_AGENT),
            preferred,
            toolContext: { guestEmail, guestEmailVerified: guestEmail !== null && payload.guestEmailVerified === true },
            onToolResult,
          });
  } catch (err) {
    // Every configured model failed (after the SDK's own retries on each), or
    // the loop around them did.
    // Retrying the whole task would only run the same calls again; a person
    // can answer now. Errors talking to Chatwoot or the database still throw
    // below, so the queue retries those.
    console.error("Agent loop failed for conversation %d", conversationId, err);
    reportError(err, { area: "agent-loop", conversationId, eventId });
    // Keep what the turn already spent and looked up: the budget sums it, and
    // the note shows the team what the assistant found before it failed.
    const partial = err instanceof AgentLoopError ? err : null;
    outcome = {
      kind: "escalate",
      reason: "The assistant could not answer (the language model failed or timed out).",
      code: "unavailable",
      toolLog: partial?.toolLog ?? [],
      usage: partial?.usage ?? { modelCalls: 0, promptTokens: 0, completionTokens: 0 },
    };
  } finally {
    await setTypingStatus(conversationId, false).catch(() => {});
  }

  if (isHost) outcome = withoutTeamMarker(outcome);

  // Lookups from attempts on models that failed before another one answered.
  // The usage record and the hand-off note count them; the amount check below
  // does not, since the model that answered never saw them. Read here: the
  // steps below may rebuild `outcome`.
  const earlierLookups = outcome.earlierAttempts ?? [];
  const allLookups = (toolLog: ToolCallLogEntry[]) => [...earlierLookups, ...toolLog];

  // Every euro amount in what the assistant writes must come from a lookup, a
  // docs passage or the conversation itself (earlier replies passed this same
  // check). Anything else is a figure the model made up or worked out; a
  // person checks it instead (src/reply-check.ts). The same goes for the
  // partial answer that may come before a hand-off or a card.
  const amountNobodyGave = (text: string) =>
    unsupportedAmount(text, outcome.toolLog, turns.map((t) => t.content));
  // What the check stopped, for the hand-off note only: never posted.
  let heldBack: string | undefined;
  if (outcome.kind === "reply" || (outcome.kind === "card" && outcome.reply)) {
    const text = outcome.kind === "reply" ? outcome.text : outcome.reply!;
    const amount = amountNobodyGave(text);
    if (amount) {
      trace("process", "reply held back: unsupported amount", { amount });
      heldBack = text;
      outcome = {
        kind: "escalate",
        reason: `The assistant's answer stated ${amount}, which none of its lookups returned, so it was not sent.`,
        code: "check_amount",
        toolLog: outcome.toolLog,
        usage: outcome.usage,
      };
    }
  } else if (outcome.kind === "escalate" && outcome.reply) {
    // The hand-off happens anyway; only the partial answer is held back.
    const amount = amountNobodyGave(outcome.reply);
    if (amount) {
      trace("process", "partial answer held back: unsupported amount", { amount });
      heldBack = outcome.reply;
      const { reply: _heldBack, ...rest } = outcome;
      outcome = {
        ...rest,
        reason: `${outcome.reason} Its answer to part of the question stated ${amount}, which none of its lookups returned, so it was not sent.`,
      };
    }
  }

  // The model took a few seconds; a person may have picked the conversation
  // up, or resolved it, meanwhile. Then the bot writes nothing: no reply, and
  // no hand-off either, which would reopen a resolved conversation.
  if (!(await stillWithAssistant(conversationId))) {
    trace("process", "a person took over while the model worked, staying quiet", { conversationId });
    await markEventReplied(eventId);
    await finish("taken_over", outcome.usage, allLookups(outcome.toolLog));
    return;
  }

  // The host wrote again while this answer was made: one answer, to everything.
  if (isHost && (await wroteAgain(await ticketMessages(payload), payload.messageId))) {
    trace("process", "the host wrote again while the model worked, leaving it to that message's turn", { conversationId });
    await markEventReplied(eventId);
    await finish("superseded", outcome.usage, allLookups(outcome.toolLog));
    return;
  }

  // A partial answer goes out first, as the assistant's own message, so the
  // host or guest reads it before the hand-off line or the card. A failure
  // between the two is retried as a whole by the queue, like a reply whose
  // bookkeeping failed: rare, and at worst the answer shows twice.
  const posted: CachedTurn[] = [];
  if ((outcome.kind === "escalate" || outcome.kind === "card") && outcome.reply) {
    trace("process", "posting the partial answer first", { length: outcome.reply.length });
    await postReply(conversationId, isHost ? outcome.reply : withGuestAiNotice(outcome.reply));
    posted.push({ role: "assistant", content: outcome.reply });
  }

  if (outcome.kind === "escalate") {
    const notice = await escalate(outcome.reason, outcome.code, allLookups(outcome.toolLog), guestTexts, heldBack, outcome.reply);
    await setConversationCache(conversationId, [
      ...turns,
      ...posted,
      ...(notice ? [{ role: "assistant" as const, content: notice }] : []),
    ]);
    await finish("escalated", outcome.usage, allLookups(outcome.toolLog), outcome.code);
    return;
  }

  if (outcome.kind === "card") {
    // The fixed message, with buttons the support panel draws from its code.
    // The ticket stays with the assistant: the host picks a person or closes it.
    trace("process", "posting a card", { conversationId, card: outcome.card });
    await postCardMessage(conversationId, outcome.card);
    await markEventReplied(eventId);
    await setConversationCache(conversationId, [
      ...turns,
      ...posted,
      { role: "assistant", content: cardText(outcome.card) },
    ]);
    await finish("redirected", outcome.usage, allLookups(outcome.toolLog));
    return;
  }

  trace("process", "replying", { conversationId, length: outcome.text.length });
  await postReply(conversationId, isHost ? outcome.text : withGuestAiNotice(outcome.text));
  await markEventReplied(eventId);
  await setConversationCache(conversationId, [
    ...turns,
    { role: "assistant", content: outcome.text },
  ]);
  await finish("reply", outcome.usage, allLookups(outcome.toolLog));
  trace("process", "done", { eventId });
}
