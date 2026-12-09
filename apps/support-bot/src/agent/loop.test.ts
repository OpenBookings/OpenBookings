import { describe, expect, it } from "bun:test";
import {
  cachedTokensOf,
  GUEST_AGENT,
  MAX_TOOL_ITERATIONS,
  promptCacheKey,
  runAgentLoop,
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
      reason: "Unable to resolve after max tool calls.",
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
      reason: "Unable to resolve after max tool calls.",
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

  it("reads cached prompt tokens however the usage block carries them", () => {
    expect(cachedTokensOf({ promptTokens: 1200, prompt_tokens_details: { cached_tokens: 1024 } })).toBe(1024);
    expect(cachedTokensOf({ promptTokensDetails: { cachedTokens: 64 } })).toBe(64);
    expect(cachedTokensOf({ promptTokens: 1200 })).toBe(0);
    expect(cachedTokensOf(undefined)).toBe(0);
    expect(cachedTokensOf({ prompt_tokens_details: { cached_tokens: "lots" } })).toBe(0);
  });
});
