import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  attributeCalls,
  botTurns,
  chatwootCalls,
  contextCache,
  conversationStatuses,
  processedEvents,
  readsFirst,
  reservations,
  resetMocks,
  stripePayment,
  typingCalls,
} from "./testing/mocks";
import { CONVERSATION_LIMIT, CONVERSATION_TOKEN_LIMIT } from "./limits";
import { HANDOFF_MESSAGES } from "./handoff-message";
import type { ChatFn, ChatResponse } from "./agent/loop";
import { cardText } from "@openbookings/support/assistant-card";
import { GUEST_AI_NOTICE, withGuestAiNotice } from "./ai-notice";

/**
 * Async-processor tests. The DB and the Chatwoot API are mocked so the whole
 * pipeline runs offline; what's under test is the second idempotency layer
 * (a queue retry must not double-post to the guest) and that both
 * escalation paths — rule-based and model-driven — leave the conversation in
 * the same state.
 */

const { processConversation, MAX_MESSAGE_CHARS, helpSearchCounts } = await import("./process");

/** A chat fn that replays a fixed script and counts how often it was called. */
function scriptedChat(responses: ChatResponse[]) {
  const remaining = [...responses];
  let calls = 0;
  const chat: ChatFn = async () => {
    calls++;
    const next = remaining.shift();
    if (!next) throw new Error("scripted chat exhausted");
    return next;
  };
  return Object.assign(chat, { callCount: () => calls });
}

/** The same for a host turn, whose first call reads the question. */
const hostChat = (responses: ChatResponse[]) => readsFirst(scriptedChat(responses));

function toolCall(name: string, args: unknown, id = "c1") {
  return { id, function: { name, arguments: JSON.stringify(args) } };
}

const EVENT_ID = "message_created:1";

const payload = (overrides: Record<string, unknown> = {}) => ({
  eventId: EVENT_ID,
  conversationId: 77,
  messageId: 1,
  content: "What time is check-in?",
  guestEmail: "guest@example.com",
  ...overrides,
});

/** The observable hand-off state, independent of the reason text. */
function handoffState() {
  return {
    publicReplies: chatwootCalls.filter((c) => c.kind === "reply").map((c) => c.content),
    postedPrivateNote: chatwootCalls.some((c) => c.kind === "note"),
    status: chatwootCalls.find((c) => c.kind === "status")?.status ?? null,
    eventMarkedReplied: processedEvents.get(EVENT_ID)?.repliedAt === true,
  };
}

const ESCALATED = {
  // The guest is told, in fixed words; nothing the model wrote goes out.
  publicReplies: [HANDOFF_MESSAGES.en],
  postedPrivateNote: true,
  status: "open",
  eventMarkedReplied: true,
};

beforeEach(resetMocks);

describe("processConversation idempotency", () => {
  it("posts one guest reply and marks the event replied", async () => {
    const chat = scriptedChat([{ content: "Check-in is from 15:00." }]);

    await processConversation(payload(), { chat });

    expect(chatwootCalls).toEqual([
      { kind: "reply", conversationId: 77, content: withGuestAiNotice("Check-in is from 15:00.") },
    ]);
    expect(processedEvents.get(EVENT_ID)?.repliedAt).toBe(true);
  });

  it("does not post a second reply when the queue retries the same task", async () => {
    await processConversation(payload(), {
      chat: scriptedChat([{ content: "Check-in is from 15:00." }]),
    });

    // Retry of the identical task body.
    const retry = scriptedChat([{ content: "Check-in is from 15:00." }]);
    await processConversation(payload(), { chat: retry });

    expect(chatwootCalls.filter((c) => c.kind === "reply")).toHaveLength(1);
    // The retry short-circuits before spending a Mistral call.
    expect(retry.callCount()).toBe(0);
  });

  it("does not re-escalate when a retried task had already escalated", async () => {
    const content = "I want to talk to a human";
    await processConversation(payload({ content }), {
      chat: scriptedChat([
        { content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Guest asked" })] },
      ]),
    });
    expect(chatwootCalls.filter((c) => c.kind === "note")).toHaveLength(1);

    const retry = scriptedChat([]);
    await processConversation(payload({ content }), { chat: retry });

    expect(retry.callCount()).toBe(0);
    expect(chatwootCalls.filter((c) => c.kind === "note")).toHaveLength(1);
    expect(chatwootCalls.filter((c) => c.kind === "status")).toHaveLength(1);
  });
});

describe("escalation hand-off parity", () => {
  it("produces the same hand-off state whether the rule or the model escalates", async () => {
    // Rule-based: dispute vocabulary short-circuits before any model call.
    const ruleChat = scriptedChat([]);
    await processConversation(payload({ content: "I've started a chargeback with my bank" }), {
      chat: ruleChat,
    });
    const ruleState = handoffState();
    const ruleNote = chatwootCalls.find((c) => c.kind === "note")!;

    expect(ruleChat.callCount()).toBe(0); // Mistral never called.

    resetMocks();

    // Model-driven: the same hand-off, reached through the tool call.
    await processConversation(payload({ content: "Let me talk to someone" }), {
      chat: scriptedChat([
        { content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Guest wants a person" })] },
      ]),
    });
    const modelState = handoffState();
    const modelNote = chatwootCalls.find((c) => c.kind === "note")!;

    expect(modelState).toEqual(ruleState);
    expect(ruleState).toEqual(ESCALATED);

    // Same note shape both ways; only the reason line differs.
    for (const note of [ruleNote, modelNote]) {
      expect(note.content).toStartWith("**Why you have this:**");
    }
    expect(ruleNote.content).toContain("chargeback");
    expect(modelNote.content).toContain("Guest wants a person");
  });

  it("escalates without replying when the loop hits the iteration cap", async () => {
    const endless: ChatResponse = {
      content: null,
      toolCalls: [toolCall("get_reservation", { booking_reference: "not-a-uuid" })],
    };

    await processConversation(payload({ content: "where is my booking" }), {
      chat: scriptedChat(Array(100).fill(endless)),
    });

    expect(handoffState()).toEqual(ESCALATED);
  });
});

describe("hand-off notice", () => {
  it("posts the notice after the note and the status change", async () => {
    await processConversation(payload({ content: "I want to talk to a human" }), {
      chat: scriptedChat([{ content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Asked" })] }]),
    });
    expect(chatwootCalls.map((c) => c.kind)).toEqual(["note", "status", "reply"]);
  });

  it("answers in the guest's language when it can tell", async () => {
    await processConversation(payload({ content: "Ik wil graag mijn boeking annuleren, kan dat nog?" }), {
      chat: scriptedChat([{ content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Cancel" })] }]),
    });
    expect(handoffState().publicReplies).toEqual([HANDOFF_MESSAGES.nl]);
  });

  it("tells the guest on a rule-driven hand-off too, without calling the model", async () => {
    const chat = scriptedChat([]);
    await processConversation(payload({ content: "Ich habe eine Rückbuchung bei meiner Bank beantragt" }), { chat });
    expect(chat.callCount()).toBe(0);
    expect(handoffState().publicReplies).toEqual([HANDOFF_MESSAGES.de]);
  });

  it("posts no guest notice on host tickets, but the hand-off line with its reason", async () => {
    await processConversation(payload({ audience: "host", guestEmail: null, hostUserId: "u1", content: "I need a person" }), {
      chat: hostChat([
        { content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Asked", why: "asked_for_person" })] },
      ]),
    });
    expect(handoffState()).toMatchObject({ publicReplies: [], postedPrivateNote: true, status: "open" });
    expect(chatwootCalls.filter((c) => c.kind === "handoff").map((c) => c.content)).toEqual(["asked_for_person"]);
  });

  it("gives a host the rule's reason when the dispute pre-check hands off", async () => {
    const chat = scriptedChat([]);
    await processConversation(
      payload({ audience: "host", guestEmail: null, hostUserId: "u1", content: "The guest filed a chargeback with their bank" }),
      { chat },
    );
    expect(chat.callCount()).toBe(0);
    expect(chatwootCalls.filter((c) => c.kind === "handoff").map((c) => c.content)).toEqual(["dispute"]);
  });

  it("never posts the hand-off line on guest conversations", async () => {
    await processConversation(payload({ content: "I want to talk to a human" }), {
      chat: scriptedChat([{ content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Asked" })] }]),
    });
    expect(chatwootCalls.some((c) => c.kind === "handoff")).toBe(false);
  });
});

describe("model failure", () => {
  it("hands off instead of leaving the guest without an answer", async () => {
    const failing: ChatFn = async () => {
      throw new Error("Mistral 503");
    };
    await processConversation(payload(), { chat: failing });

    expect(handoffState()).toEqual(ESCALATED);
    expect(chatwootCalls.find((c) => c.kind === "note")?.content).toContain("could not answer");
    // The typing indicator is switched off again.
    expect(typingCalls.at(-1)).toEqual({ conversationId: 77, on: false });
  });

  it("keeps the usage and lookups from before the failure", async () => {
    seedTurn(EVENT_ID);
    reservations.set("OB-1", { bookingId: "OB-1", guestEmail: "guest@example.com" });
    let calls = 0;
    const chat: ChatFn = async () => {
      calls++;
      if (calls === 1) {
        return {
          content: null,
          toolCalls: [toolCall("get_reservation", { booking_reference: "OB-1" })],
          usage: { promptTokens: 900, completionTokens: 40 },
        };
      }
      throw new Error("Mistral timeout");
    };
    await processConversation(payload({ content: "What did I pay for OB-1?", guestEmailVerified: true }), { chat });

    expect(handoffState()).toEqual(ESCALATED);
    expect(botTurns.find((t) => t.eventId === EVENT_ID)).toMatchObject({
      outcome: "escalated",
      modelCalls: 1,
      promptTokens: 900,
      completionTokens: 40,
      toolCalls: 1,
    });
    expect(chatwootCalls.find((c) => c.kind === "note")?.content).toContain("could not answer");
  });

  it("hands off when the reply was cut off at the token cap", async () => {
    await processConversation(payload(), {
      chat: scriptedChat([{ content: "Your refund will be €12", truncated: true }]),
    });
    expect(handoffState()).toEqual(ESCALATED);
  });
});

describe("a person has taken over", () => {
  it("stays quiet and spends no model call when the conversation is already open", async () => {
    conversationStatuses.set(77, "open");
    const chat = scriptedChat([]);
    await processConversation(payload(), { chat });

    expect(chat.callCount()).toBe(0);
    expect(chatwootCalls).toEqual([]);
    expect(processedEvents.get(EVENT_ID)?.repliedAt).toBe(true);
  });

  it("drops the reply when a person picks the conversation up while the model works", async () => {
    const chat: ChatFn = async () => {
      conversationStatuses.set(77, "open");
      return { content: "Check-in is from 15:00." };
    };
    await processConversation(payload(), { chat });

    expect(chatwootCalls).toEqual([]);
  });

  it("does not hand off a dispute message in a conversation a person already has", async () => {
    conversationStatuses.set(77, "resolved");
    await processConversation(payload({ content: "I've started a chargeback with my bank" }), {
      chat: scriptedChat([]),
    });

    // No note, no status change: a hand-off would reopen the resolved conversation.
    expect(chatwootCalls).toEqual([]);
    expect(processedEvents.get(EVENT_ID)?.repliedAt).toBe(true);
  });

  it("does not hand off when a person takes over while the model works", async () => {
    seedTurn(EVENT_ID);
    const chat: ChatFn = async () => {
      conversationStatuses.set(77, "resolved");
      return { content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Guest wants a person" })] };
    };
    await processConversation(payload(), { chat });

    expect(chatwootCalls).toEqual([]);
    expect(botTurns.find((t) => t.eventId === EVENT_ID)?.outcome).toBe("taken_over");
  });

  it("answers anyway when the status can't be read", async () => {
    conversationStatuses.set(77, new Error("Chatwoot 502"));
    await processConversation(payload(), { chat: scriptedChat([{ content: "Check-in is from 15:00." }]) });

    expect(handoffState().publicReplies).toEqual([withGuestAiNotice("Check-in is from 15:00.")]);
  });
});

describe("a small hotel's enquiry from onboarding", () => {
  // The business app (apps/business/lib/support/server/small-hotel-enquiry.ts)
  // sets the conversation `open` before it posts the host's enquiry, then
  // hands off with "small_hotel_enquiry". Even when the webhook saw it a
  // moment too early, the bot must write nothing: a person answers these.
  const enquiry = payload({
    audience: "host",
    guestEmail: null,
    hostUserId: "user_onboarding_1",
    ticket: { category: "other", linkedType: null, linkedId: null },
    content: "Small hotel enquiry\n\nRooms: 8 (the minimum is 20)\nCity: Delft, Netherlands\n\nCan we join?",
  });

  it("gets no reply, no hand-off and no model call", async () => {
    seedTurn(EVENT_ID);
    conversationStatuses.set(77, "open");
    const chat = scriptedChat([{ content: "Hi! OpenBookings is for hotels with 20 rooms or more." }]);

    await processConversation(enquiry, { chat });

    expect(chat.callCount()).toBe(0);
    expect(chatwootCalls).toEqual([]);
    expect(typingCalls).toEqual([]);
    expect(botTurns.find((t) => t.eventId === EVENT_ID)?.outcome).toBe("taken_over");
  });
});

describe("what the host sees meanwhile", () => {
  it("is Roy's step, on host tickets only", async () => {
    await processConversation(payload(), { chat: scriptedChat([{ content: "From 15:00." }]) });
    expect(attributeCalls).toEqual([]);
    resetMocks();
    await processConversation(payload({ audience: "host", guestEmail: null, hostUserId: "u1" }), { chat: hostChat([{ content: "Payouts run weekly." }]) });
    expect(attributeCalls[0]).toEqual({ roy_step: "read" });
    expect(attributeCalls.at(-1)).toEqual({ roy_step: "check" });
  });
});

describe("message length", () => {
  it("shows the model at most MAX_MESSAGE_CHARS of a message", async () => {
    let seen = "";
    const chat: ChatFn = async (messages) => {
      seen = messages.at(-1)?.content ?? "";
      return { content: "Thanks." };
    };
    await processConversation(payload({ content: "a".repeat(MAX_MESSAGE_CHARS + 500) }), { chat });

    expect(seen.length).toBeLessThan(MAX_MESSAGE_CHARS + 50);
    expect(seen.endsWith("[message shortened]")).toBe(true);
  });
});

/** A usage row as the webhook writes it, before the task runs. */
function seedTurn(eventId: string, extra: Partial<(typeof botTurns)[number]> = {}) {
  botTurns.push({
    eventId,
    conversationId: 77,
    contactId: 5,
    audience: "guest",
    receivedAt: Date.now(),
    outcome: null,
    promptTokens: 0,
    completionTokens: 0,
    modelCalls: 0,
    toolCalls: 0,
    ...extra,
  });
}

describe("limits and usage", () => {
  const clearEnv = () => {
    delete process.env.GUEST_ASSISTANT_ENABLED;
    delete process.env.SUPPORT_BOT_DAILY_TOKEN_BUDGET;
  };
  beforeEach(clearEnv);
  afterEach(clearEnv);

  it("records what the turn cost and how it ended", async () => {
    seedTurn(EVENT_ID);
    await processConversation(payload(), {
      chat: scriptedChat([
        {
          content: null,
          toolCalls: [toolCall("get_reservation", {})],
          usage: { promptTokens: 1000, completionTokens: 20 },
          model: "mistral-medium-2508",
        },
        {
          content: "You have no bookings yet.",
          // The second round repeats the first round's prompt: mostly cached.
          usage: { promptTokens: 1100, completionTokens: 30, cachedTokens: 960 },
          model: "mistral-medium-2508",
        },
      ]),
    });

    expect(botTurns[0]).toMatchObject({
      outcome: "reply",
      modelCalls: 2,
      promptTokens: 2100,
      completionTokens: 50,
      cachedPromptTokens: 960,
      model: "mistral-medium-2508",
      toolCalls: 1,
      handoffReason: null,
      helpSearches: 0,
      helpSearchMisses: 0,
    });
  });

  it("records why a turn went to a person", async () => {
    seedTurn(EVENT_ID);
    await processConversation(payload({ content: "Please move my booking to next week." }), {
      chat: scriptedChat([
        { content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Wants dates moved", why: "needs_action" })] },
      ]),
    });
    expect(botTurns[0]).toMatchObject({ outcome: "escalated", handoffReason: "needs_action" });
  });

  it("records a rule-driven hand-off with its code too", async () => {
    seedTurn(EVENT_ID);
    await processConversation(payload({ content: "I will file a chargeback with my bank." }), { chat: scriptedChat([]) });
    expect(botTurns[0]).toMatchObject({ outcome: "escalated", handoffReason: "dispute", modelCalls: 0 });
  });

  it("hands a conversation going faster than a person types to the team, without the model", async () => {
    for (let i = 0; i <= CONVERSATION_LIMIT.messages; i++) seedTurn(`message_created:${100 + i}`);
    seedTurn(EVENT_ID);
    const chat = scriptedChat([]);
    await processConversation(payload(), { chat });

    expect(chat.callCount()).toBe(0);
    expect(handoffState()).toEqual(ESCALATED);
    expect(botTurns.find((t) => t.eventId === EVENT_ID)?.outcome).toBe("rate_limited");
  });

  it("hands off a conversation that used its own token limit, without the model", async () => {
    const half = CONVERSATION_TOKEN_LIMIT.tokens / 2;
    seedTurn("message_created:60", { promptTokens: half, completionTokens: half });
    seedTurn(EVENT_ID);
    const chat = scriptedChat([]);
    await processConversation(payload(), { chat });

    expect(chat.callCount()).toBe(0);
    expect(handoffState()).toEqual(ESCALATED);
    expect(chatwootCalls.find((c) => c.kind === "note")?.content).toContain("This conversation used");
    expect(botTurns.find((t) => t.eventId === EVENT_ID)?.outcome).toBe("over_budget");
  });

  it("doesn't count another conversation's tokens against this one", async () => {
    seedTurn("message_created:61", { conversationId: 12, promptTokens: CONVERSATION_TOKEN_LIMIT.tokens, completionTokens: 0 });
    seedTurn(EVENT_ID);
    const chat = scriptedChat([{ content: "Hallo!" }]);
    await processConversation(payload(), { chat });

    expect(chat.callCount()).toBe(1);
    expect(botTurns.find((t) => t.eventId === EVENT_ID)?.outcome).not.toBe("over_budget");
  });

  it("hands off once today's token budget is spent", async () => {
    process.env.SUPPORT_BOT_DAILY_TOKEN_BUDGET = "1000";
    seedTurn("message_created:50", { conversationId: 12, promptTokens: 900, completionTokens: 100 });
    seedTurn(EVENT_ID);
    const chat = scriptedChat([]);
    await processConversation(payload(), { chat });

    expect(chat.callCount()).toBe(0);
    expect(handoffState()).toEqual(ESCALATED);
    expect(chatwootCalls.find((c) => c.kind === "note")?.content).toContain("budget");
    expect(botTurns.find((t) => t.eventId === EVENT_ID)?.outcome).toBe("over_budget");
  });

  it("hands every guest message to the team while the guest assistant is switched off", async () => {
    process.env.GUEST_ASSISTANT_ENABLED = "false";
    seedTurn(EVENT_ID);
    const chat = scriptedChat([]);
    await processConversation(payload(), { chat });

    expect(chat.callCount()).toBe(0);
    expect(handoffState()).toEqual(ESCALATED);
    expect(botTurns[0]?.outcome).toBe("disabled");
  });

  it("keeps answering hosts when only the guest assistant is off", async () => {
    process.env.GUEST_ASSISTANT_ENABLED = "false";
    await processConversation(payload({ audience: "host", guestEmail: null, hostUserId: "u1" }), {
      chat: hostChat([{ content: "Payouts run weekly." }]),
    });
    expect(handoffState().publicReplies).toEqual(["Payouts run weekly."]);
  });
});

describe("amount check", () => {
  it("posts a reply whose amounts all came from a lookup", async () => {
    reservations.set("OB-1", { bookingId: "OB-1", guestEmail: "guest@example.com" });
    await processConversation(payload({ content: "How much did I pay for OB-1?", guestEmailVerified: true }), {
      chat: scriptedChat([
        { content: null, toolCalls: [toolCall("get_reservation", { booking_reference: "OB-1" })] },
        { content: "You paid €207.00, including €16.50 tourist tax." },
      ]),
    });
    expect(handoffState().publicReplies).toEqual([withGuestAiNotice("You paid €207.00, including €16.50 tourist tax.")]);
  });

  it("holds back a reply with an amount nobody gave the bot, and hands off", async () => {
    await processConversation(payload({ content: "How much will I get back?" }), {
      chat: scriptedChat([{ content: "You'll get €150.00 back." }]),
    });
    expect(handoffState()).toEqual(ESCALATED);
    expect(chatwootCalls.find((c) => c.kind === "note")?.content).toContain("150.00");
    expect(chatwootCalls.some((c) => c.kind === "reply" && c.content.includes("150"))).toBe(false);
  });

  it("puts the answer it held back in the note, for the person who picks the ticket up", async () => {
    await processConversation(payload({ content: "How much will I get back?" }), {
      chat: scriptedChat([{ content: "You'll get €150.00 back within 10 days." }]),
    });
    expect(chatwootCalls.find((c) => c.kind === "note")?.content).toContain(
      "**Draft, not sent**\n> You'll get €150.00 back within 10 days.",
    );
  });
});

describe("payment rule", () => {
  // The model reads the payment in euros; the rule still reads it in cents.
  it("hands a large refund to a person off the payment lookup, before the model answers", async () => {
    reservations.set("OB-1", { bookingId: "OB-1", guestEmail: "guest@example.com" });
    stripePayment.summary = {
      paymentIntentId: "pi_test",
      status: "succeeded",
      amount: 250160,
      currency: "eur",
      amountRefunded: 100000,
      fullyRefunded: false,
      disputed: false,
      refunds: [{ id: "re_1", status: "succeeded", amount: 100000, currency: "eur", reason: null, created: "2026-12-15T10:00:00.000Z" }],
    };
    const chat = scriptedChat([
      { content: null, toolCalls: [toolCall("get_payment_status", { booking_reference: "OB-1" })] },
      { content: "Your refund of €1,000.00 is on its way." },
    ]);
    await processConversation(payload({ content: "Where is my refund for OB-1?", guestEmailVerified: true }), { chat });
    expect(handoffState()).toEqual(ESCALATED);
    expect(chatwootCalls.find((c) => c.kind === "note")?.content).toContain("refund activity");
    expect(chat.callCount()).toBe(1);
  });
});

describe("payment rule", () => {
  // The model reads the payment in euros; the rule still reads it in cents.
  it("hands a large refund to a person off the payment lookup, before the model answers", async () => {
    reservations.set("OB-1", { bookingId: "OB-1", guestEmail: "guest@example.com" });
    stripePayment.summary = {
      paymentIntentId: "pi_test",
      status: "succeeded",
      amount: 250160,
      currency: "eur",
      amountRefunded: 100000,
      fullyRefunded: false,
      disputed: false,
      refunds: [{ id: "re_1", status: "succeeded", amount: 100000, currency: "eur", reason: null, created: "2026-12-15T10:00:00.000Z" }],
    };
    const chat = scriptedChat([
      { content: null, toolCalls: [toolCall("get_payment_status", { booking_reference: "OB-1" })] },
      { content: "Your refund of €1,000.00 is on its way." },
    ]);
    await processConversation(payload({ content: "Where is my refund for OB-1?", guestEmailVerified: true }), { chat });
    expect(handoffState()).toEqual(ESCALATED);
    expect(chatwootCalls.find((c) => c.kind === "note")?.content).toContain("refund activity");
    expect(chat.callCount()).toBe(1);
  });
});

describe("partial answer before a hand-off", () => {
  const host = (content: string) => payload({ audience: "host", guestEmail: null, hostUserId: "u1", content });

  it("posts what it could answer first, then the note, the status and the hand-off line", async () => {
    await processConversation(host("The rates grid shows an error. Also, where do I set a minimum stay?"), {
      chat: hostChat([
        {
          content: null,
          toolCalls: [
            toolCall("escalate_to_human", { reason: "Rates grid error", why: "app_error", reply: "  Minimum stays are restrictions, under Rates.  " }),
          ],
        },
      ]),
    });
    expect(chatwootCalls.map((c) => c.kind)).toEqual(["reply", "note", "status", "handoff"]);
    expect(chatwootCalls[0]).toMatchObject({ kind: "reply", content: "Minimum stays are restrictions, under Rates." });
    expect(contextCache.get(77)?.at(-1)).toEqual({ role: "assistant", content: "Minimum stays are restrictions, under Rates." });
  });

  it("gives a guest the answer, then the fixed hand-off notice", async () => {
    await processConversation(payload({ content: "I want to change my dates. What time is check-in?" }), {
      chat: scriptedChat([
        { content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Change dates", reply: "Check-in is from 15:00." })] },
      ]),
    });
    expect(handoffState()).toEqual({ ...ESCALATED, publicReplies: [withGuestAiNotice("Check-in is from 15:00."), HANDOFF_MESSAGES.en] });
  });

  it("holds back a partial answer with an amount nobody gave the bot, but still hands off", async () => {
    await processConversation(payload({ content: "Cancel my booking please, and how much do I get back?" }), {
      chat: scriptedChat([
        { content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Cancel", reply: "You'll get €150.00 back." })] },
      ]),
    });
    expect(handoffState()).toEqual(ESCALATED);
    expect(chatwootCalls.find((c) => c.kind === "note")?.content).toContain("€150.00");
    expect(chatwootCalls.find((c) => c.kind === "note")?.content).toContain("**Draft, not sent**\n> You'll get €150.00 back.");
  });

  it("posts nothing extra when the model hands off without an answer", async () => {
    await processConversation(payload({ content: "I want a person" }), {
      chat: scriptedChat([{ content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Asked", reply: "   " })] }]),
    });
    expect(handoffState()).toEqual(ESCALATED);
  });
});

describe("Stripe payouts card", () => {
  const host = (content: string) => payload({ audience: "host", guestEmail: null, hostUserId: "u1", content });

  it("posts the card, keeps the ticket with the assistant and records the turn as redirected", async () => {
    seedTurn(EVENT_ID);
    await processConversation(host("My payout hasn't arrived yet."), {
      chat: hostChat([{ content: null, toolCalls: [toolCall("point_to_stripe", {})] }]),
    });
    expect(chatwootCalls).toEqual([{ kind: "card", conversationId: 77, content: "stripe_payouts" }]);
    expect(processedEvents.get(EVENT_ID)?.repliedAt).toBe(true);
    expect(contextCache.get(77)?.at(-1)).toEqual({ role: "assistant", content: cardText("stripe_payouts") });
    expect(botTurns[0]).toMatchObject({ outcome: "redirected", handoffReason: null });
  });

  it("posts an answer to the rest of the message before the card", async () => {
    await processConversation(host("My payout is late, and how do I close a room?"), {
      chat: hostChat([{ content: null, toolCalls: [toolCall("point_to_stripe", { reply: "Close a room in Availability." })] }]),
    });
    expect(chatwootCalls).toEqual([
      { kind: "reply", conversationId: 77, content: "Close a room in Availability." },
      { kind: "card", conversationId: 77, content: "stripe_payouts" },
    ]);
  });

  it("hands off instead when the answer with the card states an amount nobody gave the bot", async () => {
    await processConversation(host("Where is my payout?"), {
      // The same made-up amount in all three tries.
      chat: hostChat(Array(3).fill({ content: null, toolCalls: [toolCall("point_to_stripe", { reply: "Your payout of €480.00 is on its way." })] })),
    });
    expect(chatwootCalls.map((c) => c.kind)).toEqual(["note", "status", "handoff"]);
    expect(chatwootCalls.find((c) => c.kind === "handoff")?.content).toBe("check_amount");
  });

  it("doesn't post a card a second time when the queue retries the task", async () => {
    const chat = hostChat([{ content: null, toolCalls: [toolCall("point_to_stripe", {})] }]);
    await processConversation(host("My payout hasn't arrived yet."), { chat });
    await processConversation(host("My payout hasn't arrived yet."), { chat });
    expect(chatwootCalls.filter((c) => c.kind === "card").length).toBe(1);
    expect(chat.callCount()).toBe(1);
  });

  it("never lets the guest assistant end a turn with a card, whatever the model calls", async () => {
    await processConversation(payload({ content: "Where is my refund?" }), {
      chat: scriptedChat([
        { content: null, toolCalls: [toolCall("point_to_stripe", {})] },
        { content: "Refunds take 5 to 10 days." },
      ]),
    });
    expect(chatwootCalls.some((c) => c.kind === "card")).toBe(false);
    expect(handoffState().publicReplies).toEqual([withGuestAiNotice("Refunds take 5 to 10 days.")]);
  });
});

describe("helpSearchCounts", () => {
  it("counts help searches and the ones that found nothing or failed", () => {
    const counts = helpSearchCounts([
      { name: "search_help", args: { query: "transfer" }, result: { found: false, note: "Nothing matched." } },
      { name: "search_help", args: { query: "payout" }, result: { found: true, passages: [] } },
      { name: "search_help", args: { query: "payout timeline" }, result: { error: "boom" }, failed: true },
      { name: "get_reservation", args: {}, result: { found: false } },
    ]);
    expect(counts).toEqual({ searches: 3, misses: 2 });
  });
});

describe("AI notice (EU AI Act art. 50)", () => {
  it("ends every guest reply with the fixed AI notice, added by the code", async () => {
    await processConversation(payload(), { chat: scriptedChat([{ content: "Check-in is from 15:00." }]) });
    expect(handoffState().publicReplies).toEqual([withGuestAiNotice("Check-in is from 15:00.")]);
  });

  it("keeps the notice out of what the model sees next turn", async () => {
    await processConversation(payload(), { chat: scriptedChat([{ content: "Check-in is from 15:00." }]) });
    const cached = contextCache.get(77) ?? [];
    expect(JSON.stringify(cached)).not.toContain(GUEST_AI_NOTICE);
  });

  it("leaves host replies alone: the panel labels the assistant itself", async () => {
    await processConversation(payload({ audience: "host", guestEmail: null, hostUserId: "u1" }), {
      chat: hostChat([{ content: "Payouts run weekly." }]),
    });
    expect(handoffState().publicReplies).toEqual(["Payouts run weekly."]);
  });
});
