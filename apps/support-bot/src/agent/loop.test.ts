import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { isFailoverError, sharedCooldowns } from "@openbookings/ai";
import { APICallError, MockLanguageModelV4, streamed } from "@openbookings/ai/testing";
import {
  AgentLoopError,
  GUEST_AGENT,
  MAX_OUTPUT_TOKENS,
  MAX_REPLY_CHARS,
  MAX_TOOL_ITERATIONS,
  modelChat,
  promptCacheKey,
  runAgentLoop,
  runTurn,
  toModelMessages,
  type ChatFn,
  type ChatResponse,
  type LoopMessage,
} from "./loop";
import type { ToolContext } from "./tools";

// Non-UUID booking references make the reservation tools return "not found"
// without touching the database, so the loop is exercised end-to-end offline.

/** An identified guest — these tests are about loop control flow, not authorization. */
const GUEST: ToolContext = { guestEmail: "guest@example.com", guestEmailVerified: true };

function scriptedChat(responses: ChatResponse[]): { chat: ChatFn; calls: LoopMessage[][] } {
  const calls: LoopMessage[][] = [];
  const remaining = [...responses];
  return {
    calls,
    chat: async (messages) => {
      calls.push(messages.map((m) => ({ ...m })));
      const next = remaining.shift();
      if (!next) throw new Error("scripted chat exhausted");
      return next;
    },
  };
}

function toolCall(name: string, args: unknown, id = "call_1") {
  return { id, function: { name, arguments: JSON.stringify(args) } };
}

describe("runAgentLoop", () => {
  it("resolves a query needing two chained tool calls in one turn", async () => {
    const { chat, calls } = scriptedChat([
      { content: null, toolCalls: [toolCall("get_reservation", { booking_reference: "REF-1" })] },
      { content: null, toolCalls: [toolCall("get_cancellation_policy", { booking_reference: "REF-1" }, "call_2")] },
      { content: "Your booking is refundable until 5 days before check-in." },
    ]);

    const outcome = await runAgentLoop({
      turns: [{ role: "user", content: "Is my booking refundable?" }],
      chat,
      toolContext: GUEST,
    });

    expect(outcome.kind).toBe("reply");
    if (outcome.kind === "reply") {
      expect(outcome.text).toContain("refundable");
      expect(outcome.toolLog.map((t) => t.name)).toEqual([
        "get_reservation",
        "get_cancellation_policy",
      ]);
    }
    // Each tool result was fed back to the model before the next call.
    const lastMessages = calls[2]!;
    expect(lastMessages.filter((m) => m.role === "tool")).toHaveLength(2);
  });

  it("treats escalate_to_human as terminal and surfaces the reason", async () => {
    const { chat } = scriptedChat([
      {
        content: null,
        toolCalls: [
          toolCall("get_reservation", { booking_reference: "REF-1" }),
          toolCall("escalate_to_human", { reason: "Guest wants a person" }, "call_2"),
        ],
      },
    ]);

    const outcome = await runAgentLoop({
      turns: [{ role: "user", content: "Let me talk to a human" }],
      chat,
      toolContext: GUEST,
    });

    expect(outcome).toMatchObject({ kind: "escalate", reason: "Guest wants a person" });
  });

  it("passes the model's hand-off case through as the host-facing code", async () => {
    const { chat } = scriptedChat([
      { content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Wants a refund", why: "needs_action" })] },
    ]);
    const outcome = await runAgentLoop({ turns: [{ role: "user", content: "Refund me" }], chat, toolContext: GUEST });
    expect(outcome).toMatchObject({ kind: "escalate", code: "needs_action" });
  });

  it("defaults to cant_answer when the model names no case", async () => {
    const { chat } = scriptedChat([{ content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Unsure" })] }]);
    const outcome = await runAgentLoop({ turns: [{ role: "user", content: "Hmm" }], chat, toolContext: GUEST });
    expect(outcome).toMatchObject({ kind: "escalate", code: "cant_answer" });
  });

  it("carries the partial answer with the hand-off, trimmed, and drops an empty or overlong one", async () => {
    const answered = scriptedChat([
      { content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Change dates", reply: " Check-in is from 15:00. " })] },
    ]);
    expect(await runAgentLoop({ turns: [{ role: "user", content: "Hi" }], chat: answered.chat, toolContext: GUEST })).toMatchObject({
      kind: "escalate",
      reply: "Check-in is from 15:00.",
    });
    for (const reply of ["  ", "x".repeat(MAX_REPLY_CHARS + 1)]) {
      const { chat } = scriptedChat([{ content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Asked", reply })] }]);
      const outcome = await runAgentLoop({ turns: [{ role: "user", content: "Hi" }], chat, toolContext: GUEST });
      expect(outcome).not.toHaveProperty("reply");
    }
  });

  it("keeps the reason and the partial answer when the model names a case that doesn't exist", async () => {
    const { chat } = scriptedChat([
      { content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Grid error", why: "app_error", reply: "Restrictions are under Rates." })] },
    ]);
    const outcome = await runAgentLoop({ turns: [{ role: "user", content: "Hi" }], chat, toolContext: GUEST });
    expect(outcome).toMatchObject({ kind: "escalate", reason: "Grid error", code: "cant_answer", reply: "Restrictions are under Rates." });
  });

  it("ends the turn with a card only for a profile that has that card tool", async () => {
    const withCard = { ...GUEST_AGENT, cards: { point_to_stripe: "stripe_payouts" as const } };
    const carded = scriptedChat([{ content: null, toolCalls: [toolCall("point_to_stripe", { reply: "Also: check-in is at 15:00." })] }]);
    expect(
      await runAgentLoop({ turns: [{ role: "user", content: "Payout?" }], chat: carded.chat, profile: withCard, toolContext: GUEST }),
    ).toMatchObject({ kind: "card", card: "stripe_payouts", reply: "Also: check-in is at 15:00." });

    // The guest profile has no cards: the call is an unknown tool, fed back as an error.
    const guest = scriptedChat([{ content: null, toolCalls: [toolCall("point_to_stripe", {})] }, { content: "Refunds take a few days." }]);
    const outcome = await runAgentLoop({ turns: [{ role: "user", content: "Refund?" }], chat: guest.chat, toolContext: GUEST });
    expect(outcome).toMatchObject({ kind: "reply", text: "Refunds take a few days." });
    // Nor does an inherited object key count as a card tool.
    const proto = scriptedChat([{ content: null, toolCalls: [toolCall("toString", {})] }, { content: "Done." }]);
    expect(
      await runAgentLoop({ turns: [{ role: "user", content: "x" }], chat: proto.chat, profile: withCard, toolContext: GUEST }),
    ).toMatchObject({ kind: "reply" });
  });

  it("names a broken lookup as the reason when the model then gives up", async () => {
    const { chat } = scriptedChat([
      { content: null, toolCalls: [toolCall("get_payment_status", { booking_reference: "REF-1" })] },
      { content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Tool failed" }, "call_2")] },
    ]);
    const outcome = await runAgentLoop({
      turns: [{ role: "user", content: "Was the guest charged?" }],
      chat,
      toolContext: GUEST,
      profile: {
        ...GUEST_AGENT,
        executeTool: async (name) => ({ ok: false, error: `Tool ${name} failed to execute.`, failed: true }),
      },
    });
    expect(outcome).toMatchObject({ kind: "escalate", code: "lookup_failed" });
    if (outcome.kind === "escalate") expect(outcome.toolLog[0]?.failed).toBe(true);
  });

  it("does not blame a lookup the model merely called wrongly", async () => {
    const { chat } = scriptedChat([
      { content: null, toolCalls: [toolCall("get_payment_status", {})] },
      { content: null, toolCalls: [toolCall("escalate_to_human", { reason: "Gave up" }, "call_2")] },
    ]);
    const outcome = await runAgentLoop({ turns: [{ role: "user", content: "Payment?" }], chat, toolContext: GUEST });
    expect(outcome).toMatchObject({ kind: "escalate", code: "cant_answer" });
  });

  it("auto-escalates after the max tool-call iterations", async () => {
    const endless: ChatResponse = {
      content: null,
      toolCalls: [toolCall("get_reservation", { booking_reference: "REF-1" })],
    };
    const { chat, calls } = scriptedChat(Array(10).fill(endless));

    const outcome = await runAgentLoop({
      turns: [{ role: "user", content: "help" }],
      chat,
      toolContext: GUEST,
      maxIterations: 3,
    });

    expect(outcome).toMatchObject({
      kind: "escalate",
      reason: "The assistant couldn't find the answer.",
    });
    expect(calls).toHaveLength(4); // 3 tool iterations + the capped attempt
  });

  it("terminates at the production cap on a pathological tool-call chain", async () => {
    // A model that never stops calling tools. The scripted chat is primed
    // with far more responses than the cap allows, so if the loop failed to
    // terminate this would keep running rather than fail fast.
    const endless: ChatResponse = {
      content: null,
      toolCalls: [toolCall("get_reservation", { booking_reference: "REF-1" })],
    };
    const { chat, calls } = scriptedChat(Array(100).fill(endless));

    const outcome = await runAgentLoop({
      turns: [{ role: "user", content: "help" }],
      chat, // no maxIterations override — the real default
      toolContext: GUEST,
    });

    expect(outcome).toMatchObject({
      kind: "escalate",
      reason: "The assistant couldn't find the answer.",
    });
    // MAX_TOOL_ITERATIONS tool rounds, then one final capped attempt.
    expect(calls).toHaveLength(MAX_TOOL_ITERATIONS + 1);
    if (outcome.kind === "escalate") {
      expect(outcome.toolLog).toHaveLength(MAX_TOOL_ITERATIONS);
    }
  });

  it("lets onToolResult force escalation off a tool result", async () => {
    const { chat } = scriptedChat([
      { content: null, toolCalls: [toolCall("get_reservation", { booking_reference: "REF-1" })] },
    ]);

    const outcome = await runAgentLoop({
      turns: [{ role: "user", content: "where is my refund" }],
      chat,
      toolContext: GUEST,
      onToolResult: () => "Forced by rule-based check",
    });

    expect(outcome).toMatchObject({ kind: "escalate", reason: "Forced by rule-based check" });
  });

  it("feeds invalid tool arguments back as errors instead of crashing", async () => {
    // get_payment_status requires a booking reference; an empty object is the
    // schema violation here. (An empty get_reservation is *valid* — it means
    // "this guest's bookings".)
    const { chat, calls } = scriptedChat([
      { content: null, toolCalls: [toolCall("get_payment_status", {})] },
      { content: "Could you share your booking reference?" },
    ]);

    const outcome = await runAgentLoop({
      turns: [{ role: "user", content: "check my booking" }],
      chat,
      toolContext: GUEST,
    });

    expect(outcome.kind).toBe("reply");
    const toolMessage = calls[1]!.find((m) => m.role === "tool");
    expect(toolMessage && "content" in toolMessage ? toolMessage.content : "").toContain("Invalid arguments");
  });
});

describe("prompt caching", () => {
  it("keys the cache by conversation id alone: stable, and no personal data", () => {
    expect(promptCacheKey(77)).toBe("support-77");
    expect(promptCacheKey(77)).toBe(promptCacheKey(77));
  });

});

const usage = (input: number, output: number, cacheRead?: number) => ({
  inputTokens: { total: input, noCache: undefined, cacheRead, cacheWrite: undefined },
  outputTokens: { total: output, text: undefined, reasoning: undefined },
});

describe("modelChat (one call through the AI SDK)", () => {
  const history: LoopMessage[] = [
    { role: "system", content: "You are the assistant." },
    { role: "system", content: "Ticket: billing." },
    { role: "user", content: "Where is OB-1?" },
    {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "abcDEF123", function: { name: "get_reservation", arguments: '{"booking_reference":"OB-1"}' } }],
    },
    { role: "tool", name: "get_reservation", content: '{"found":false}', toolCallId: "abcDEF123" },
  ];

  it("sends system messages as instructions and tool rounds as the SDK's parts", () => {
    const { instructions, messages } = toModelMessages(history);
    expect(instructions).toEqual(["You are the assistant.", "Ticket: billing."]);
    expect(messages).toEqual([
      { role: "user", content: "Where is OB-1?" },
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "abcDEF123", toolName: "get_reservation", input: { booking_reference: "OB-1" } }],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "abcDEF123", toolName: "get_reservation", output: { type: "text", value: '{"found":false}' } },
        ],
      },
    ]);
  });

  it("asks for more thinking only when told to", async () => {
    const model = new MockLanguageModelV4({ doStream: streamed([{ type: "text", text: "Hi." }], "stop", usage(1, 1, 0)) });
    await modelChat(model, GUEST_AGENT, { cacheKey: "support-7", thinking: "high" })(history);
    expect(model.doStreamCalls[0]!.providerOptions).toEqual({ mistral: { promptCacheKey: "support-7", reasoningEffort: "high" } });
  });

  it("returns the reply, the model, and the usage with cached tokens", async () => {
    const model = new MockLanguageModelV4({
      modelId: "mistral-small-2603",
      doStream: streamed([{ type: "text", text: "Check-in is at 15:00." }], "stop", usage(1200, 40, 1024)),
    });
    const response = await modelChat(model, GUEST_AGENT, { cacheKey: "support-7" })(history);
    expect(response).toMatchObject({
      content: "Check-in is at 15:00.",
      toolCalls: [],
      truncated: false,
      model: "mistral-small-2603",
      usage: { promptTokens: 1200, completionTokens: 40, cachedTokens: 1024 },
    });
    const call = model.doStreamCalls[0]!;
    expect(call.maxOutputTokens).toBe(MAX_OUTPUT_TOKENS);
    // Some models refuse any temperature but their own.
    expect(call.temperature).toBeUndefined();
    expect(call.providerOptions).toEqual({ mistral: { promptCacheKey: "support-7" } });
    expect(call.prompt.filter((m) => m.role === "system").map((m) => m.content)).toEqual([
      "You are the assistant.",
      "Ticket: billing.",
    ]);
    expect(call.tools?.map((t) => t.name).sort()).toEqual(GUEST_AGENT.toolSchemas().map((t) => t.function.name).sort());
  });

  it("returns tool calls with their ids and parsed arguments, and flags a cut-off answer", async () => {
    const model = new MockLanguageModelV4({
      doStream: streamed([{ type: "tool-call", toolCallId: "XyZ987abc", toolName: "search_help", input: '{"query":"check-in"}' }], "length", usage(500, 700)),
    });
    const response = await modelChat(model)(history);
    expect(response.toolCalls).toEqual([{ id: "XyZ987abc", function: { name: "search_help", arguments: { query: "check-in" } } }]);
    expect(response.truncated).toBe(true);
  });

  it.each([[MAX_REPLY_CHARS, false], [MAX_REPLY_CHARS + 1, true]])("limits the answer, not the reasoning: %d characters", async (length, truncated) => {
    const model = new MockLanguageModelV4({
      doStream: streamed([
          { type: "reasoning", text: "x".repeat(MAX_REPLY_CHARS * 2) },
          { type: "text", text: "x".repeat(length) },
        ], "stop", usage(10, 5000)),
    });
    expect((await modelChat(model)(history)).truncated).toBe(truncated);
  });

  it("passes a call to an unknown tool on to the loop, which answers with an error", async () => {
    const model = new MockLanguageModelV4({
      doStream: streamed([{ type: "tool-call", toolCallId: "t1", toolName: "delete_everything", input: "{}" }], "tool-calls", usage(10, 5)),
    });
    const response = await modelChat(model)(history);
    expect(response.toolCalls?.map((c) => c.function.name)).toEqual(["delete_everything"]);
  });

  describe("a stream that doesn't finish", () => {
    /** Sends what it is given, then does `end`; aborts as a real provider does. */
    const broken = (parts: object[], end: (c: ReadableStreamDefaultController) => void) =>
      new MockLanguageModelV4({
        doStream: async ({ abortSignal }) => ({
          stream: new ReadableStream({
            start(c) {
              abortSignal?.addEventListener("abort", () => c.error(abortSignal.reason));
              for (const p of [{ type: "stream-start", warnings: [] }, ...parts]) c.enqueue(p);
              end(c);
            },
          }) as never,
        }),
      });
    const half = [{ type: "text-start", id: "1" }, { type: "text-delta", id: "1", delta: "You have to refund" }];
    const limits = { firstChunkMs: 30, chunkMs: 30, totalMs: 200 };
    const failure = (model: MockLanguageModelV4, signal?: AbortSignal) => modelChat(model, GUEST_AGENT, { limits })(history, signal).then(() => null, (err: unknown) => err);

    it.each([
      ["nothing comes", [], () => {}],
      ["it goes quiet halfway", half, () => {}],
      ["the connection closes halfway", half, (c: ReadableStreamDefaultController) => c.close()],
      ["the provider fails halfway", half, (c: ReadableStreamDefaultController) => (c.enqueue({ type: "error", error: new APICallError({ message: "x", url: "u", requestBodyValues: {}, statusCode: 503 }) }), c.close())],
      ["it ends with an error", half, (c: ReadableStreamDefaultController) => (c.enqueue({ type: "finish", finishReason: { unified: "error", raw: "error" }, usage: usage(1, 1) }), c.close())],
    ])("%s: no answer at all, and the next model may try", async (_, parts, end) => {
      expect(isFailoverError(await failure(broken(parts, end)))).toBe(true);
    });

    it("a slow answer that keeps coming gets its time, up to the whole limit", async () => {
      const slow = (pieces: number) =>
        broken([{ type: "text-start", id: "1" }], (c) => {
          let n = 0;
          const timer = setInterval(() => {
            if (n++ < pieces) return c.enqueue({ type: "text-delta", id: "1", delta: "a" });
            clearInterval(timer);
            for (const p of [{ type: "text-end", id: "1" }, { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: usage(1, 1) }]) c.enqueue(p);
            c.close();
          }, 15);
        });
      expect((await modelChat(slow(6), GUEST_AGENT, { limits })(history)).content).toBe("aaaaaa");
      const endless = broken([{ type: "text-start", id: "1" }], (c) => {
        const timer = setInterval(() => {
          try {
            c.enqueue({ type: "text-delta", id: "1", delta: "a" });
          } catch {
            clearInterval(timer);
          }
        }, 15);
      });
      expect(isFailoverError(await failure(endless))).toBe(true);
    });

    it("stops when the turn is over", async () => {
      const over = new AbortController();
      setTimeout(() => over.abort(), 5);
      expect(await failure(broken(half, () => {}), over.signal)).toBe(over.signal.reason);
    });
  });
});

describe("runTurn (one model per turn, failover between models)", () => {
  let warn: ReturnType<typeof spyOn>;
  beforeEach(() => {
    warn = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  const apiError = (statusCode: number) =>
    new APICallError({ message: "no", url: "https://x", requestBodyValues: {}, statusCode });

  let n = 0;
  /** Fresh refs per test: the cooldowns are process-wide. */
  const refs = () => {
    n++;
    return [`a:${n}`, `b:${n}`, `c:${n}`] as const;
  };
  const replying = (text: string, tokens = 10): ChatFn => async () => ({
    content: text,
    usage: { promptTokens: tokens, completionTokens: 1 },
    model: text,
  });
  const failing = (err: unknown, onCall?: () => void): ChatFn => async () => {
    onCall?.();
    throw err;
  };

  it("uses the conversation's model first", async () => {
    const [a, b] = refs();
    const outcome = await runTurn({
      turns: [{ role: "user", content: "hi" }],
      toolContext: { guestEmail: null, guestEmailVerified: false } as ToolContext,
      models: [{ ref: a, chat: replying("from a") }, { ref: b, chat: replying("from b") }],
      preferred: b,
    });
    expect(outcome).toMatchObject({ kind: "reply", text: "from b" });
    expect(outcome.usage.modelRef).toBe(b);
  });

  it("runs the whole turn again on the next model when one is down, and counts both", async () => {
    const [a, b] = refs();
    // Model a looks something up, then fails on its second call.
    let aCalls = 0;
    const aChat: ChatFn = async () => {
      aCalls++;
      if (aCalls === 1) {
        return {
          content: "",
          toolCalls: [{ id: "c1", function: { name: "search_help", arguments: { query: "x" } } }],
          usage: { promptTokens: 100, completionTokens: 5 },
        };
      }
      throw apiError(503);
    };
    const outcome = await runTurn({
      turns: [{ role: "user", content: "hi" }],
      toolContext: { guestEmail: null, guestEmailVerified: false } as ToolContext,
      models: [{ ref: a, chat: aChat }, { ref: b, chat: replying("from b", 7) }],
    });
    expect(outcome).toMatchObject({ kind: "reply", text: "from b" });
    expect(outcome.usage).toMatchObject({ modelRef: b, modelCalls: 2, promptTokens: 107 });
    expect(sharedCooldowns.isCooling(a)).toBe(true);
    // Model a's lookup is kept for the record and the note, apart from the
    // lookups that back model b's answer (none: b answered straight away).
    expect(outcome.toolLog).toEqual([]);
    expect(outcome.earlierAttempts?.map((e) => e.name)).toEqual(["search_help"]);
  });

  it("does not try the next model on an error it would hit too", async () => {
    const [a, b] = refs();
    let bCalled = false;
    const run = runTurn({
      turns: [{ role: "user", content: "hi" }],
      toolContext: { guestEmail: null, guestEmailVerified: false } as ToolContext,
      models: [{ ref: a, chat: failing(apiError(400)) }, { ref: b, chat: failing(apiError(400), () => (bCalled = true)) }],
    });
    const err = await run.catch((e) => e);
    expect(err).toBeInstanceOf(AgentLoopError);
    expect(bCalled).toBe(false);
  });

  it("when every model fails, throws with the model last tried", async () => {
    const [a, b] = refs();
    const err = await runTurn({
      turns: [{ role: "user", content: "hi" }],
      toolContext: { guestEmail: null, guestEmailVerified: false } as ToolContext,
      models: [{ ref: a, chat: failing(apiError(503)) }, { ref: b, chat: failing(apiError(429)) }],
    }).catch((e) => e);
    expect(err).toBeInstanceOf(AgentLoopError);
    expect((err as AgentLoopError).usage.modelRef).toBe(b);
  });

  it("when every model fails, the error carries every attempt's lookups for the note", async () => {
    const [a, b] = refs();
    const looksUpThenFails = (status: number): ChatFn => {
      let calls = 0;
      return async () => {
        if (++calls === 1) {
          return {
            content: "",
            toolCalls: [{ id: `c${status}`, function: { name: "search_help", arguments: { query: String(status) } } }],
            usage: { promptTokens: 10, completionTokens: 1 },
          };
        }
        throw apiError(status);
      };
    };
    const err = (await runTurn({
      turns: [{ role: "user", content: "hi" }],
      toolContext: { guestEmail: null, guestEmailVerified: false } as ToolContext,
      models: [{ ref: a, chat: looksUpThenFails(503) }, { ref: b, chat: looksUpThenFails(502) }],
    }).catch((e) => e)) as AgentLoopError;
    expect(err.toolLog.map((e) => (e.args as { query: string }).query)).toEqual(["503", "502"]);
    // One successful call per attempt; a call that throws reports no usage.
    expect(err.usage).toMatchObject({ modelCalls: 2, promptTokens: 20 });
  });
});
