import { Mistral } from "@mistralai/mistralai";
import type { CachedTurn } from "@openbookings/db";
import type { z } from "zod";
import type { AssistantCard } from "@openbookings/support/assistant-card";
import type { HandoffReason } from "@openbookings/support/handoff-reason";
import { env } from "../env";
import { SYSTEM_PROMPT } from "./prompt";
import {
  cardArgs,
  escalateArgs,
  executeTool,
  mistralToolSchemas,
  type ToolContext,
  type ToolExecutionResult,
} from "./tools";
import { trace } from "../trace";

export const MAX_TOOL_ITERATIONS = 5;

/**
 * Cap on one model answer. A support reply is a few short paragraphs; the cap
 * stops a runaway (or steered) answer from costing a page of tokens.
 */
export const MAX_REPLY_TOKENS = 700;

/** Low, so answers stay close to the tool results and the docs. */
export const MODEL_TEMPERATURE = 0.2;

/** One model call may take this long before it counts as failed. */
export const MODEL_TIMEOUT_MS = 30_000;

/** Structural message type shared by the loop and the injectable chat fn. */
export type LoopMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: LoopToolCall[] }
  | { role: "tool"; name: string; content: string; toolCallId: string };

type LoopToolCall = {
  id: string;
  function: { name: string; arguments: string | Record<string, unknown> };
};

/**
 * Tokens one model call used, as the provider reports them. `cachedTokens` is
 * the part of the prompt served from Mistral's prompt cache (billed at a
 * fraction); it is included in `promptTokens`, not on top of it.
 */
export type TokenUsage = { promptTokens: number; completionTokens: number; cachedTokens?: number };

export type ChatResponse = {
  content: string | null;
  toolCalls?: LoopToolCall[];
  usage?: TokenUsage;
  /** The model that actually answered, as the provider names it. */
  model?: string;
  /** The answer hit MAX_REPLY_TOKENS and stops mid-sentence. */
  truncated?: boolean;
};

/** One Mistral chat completion. Injectable so the loop is unit-testable. */
export type ChatFn = (messages: LoopMessage[]) => Promise<ChatResponse>;

/** `failed`: the tool itself broke, so a lookup the answer needed is missing. */
export type ToolCallLogEntry = { name: string; args: unknown; result: unknown; failed?: true };

/**
 * Who the agent is talking to: its system prompt and its tools. The guest
 * profile is the default; host tickets use the one in src/host/. Profiles
 * never share tools, so a host conversation can't reach guest lookups and
 * the reverse.
 */
export type AgentProfile<Ctx> = {
  name: string;
  systemPrompt: string;
  /**
   * Standing reference the model gets as a second system message, right after
   * the prompt: the same on every turn, so Mistral's prompt cache keeps it.
   * The host profile gives the help docs' contents (src/knowledge).
   */
  reference?: () => string | undefined;
  /**
   * Signal tools that end the turn with a fixed card instead of an answer:
   * tool name → card. Like escalate_to_human, they never execute; a profile
   * without one can't end a turn that way, whatever the model calls.
   */
  cards?: Readonly<Record<string, AssistantCard>>;
  toolSchemas: () => ReturnType<typeof mistralToolSchemas>;
  executeTool: (name: string, args: unknown, ctx: Ctx) => Promise<ToolExecutionResult>;
};

export const GUEST_AGENT: AgentProfile<ToolContext> = {
  name: "guest",
  systemPrompt: SYSTEM_PROMPT,
  toolSchemas: mistralToolSchemas,
  executeTool,
};

/** What one turn cost: model calls made, the tokens they used, and the model that served them. */
export type LoopUsage = TokenUsage & { modelCalls: number; model?: string | null };

export type AgentOutcome =
  | { kind: "reply"; text: string; toolLog: ToolCallLogEntry[]; usage: LoopUsage }
  | {
      kind: "escalate";
      /** For the team: the private note. */
      reason: string;
      /** For the host: the fixed reason under "Roy passed this on". */
      code: HandoffReason;
      /** What the assistant could already answer, posted before the hand-off. */
      reply?: string;
      toolLog: ToolCallLogEntry[];
      usage: LoopUsage;
    }
  | {
      kind: "card";
      card: AssistantCard;
      /** An answer to the rest of the message, posted before the card. */
      reply?: string;
      toolLog: ToolCallLogEntry[];
      usage: LoopUsage;
    };

/** A signal tool's optional partial answer: trimmed, or absent when empty. */
function partialReplyOf(reply: string | undefined): { reply?: string } {
  const text = reply?.trim();
  return text ? { reply: text } : {};
}

/**
 * One argument of a signal tool, checked on its own: undefined when missing
 * or malformed. A bad `why` must not cost the reason or the partial answer.
 */
function argOf<T extends z.ZodType>(schema: T, args: unknown, key: string): z.output<T> | undefined {
  const value = args !== null && typeof args === "object" ? (args as Record<string, unknown>)[key] : undefined;
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/**
 * The host-facing code for a hand-off. When the assistant gives up (or picks
 * no case) after a lookup broke, that broken lookup is the reason.
 */
export function handoffCode(code: HandoffReason, toolLog: ToolCallLogEntry[]): HandoffReason {
  return code === "cant_answer" && toolLog.some((e) => e.failed) ? "lookup_failed" : code;
}

function parseArgs(raw: string | Record<string, unknown>): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/**
 * The function-calling loop: conversation + tool schemas → execute returned
 * tool calls → feed results back → repeat until final text, escalation, or
 * the iteration cap (which itself escalates — never fail silent).
 *
 * `onToolResult` is the rule-driven escalation hook: called with every
 * successful tool result; returning a string forces escalation with that
 * reason.
 *
 * `toolContext` carries the server-derived guest identity every tool scopes
 * its lookups to. It is threaded through the loop rather than read from the
 * turns, because the turns are guest-authored text.
 */
export async function runAgentLoop<Ctx = ToolContext>(opts: {
  turns: CachedTurn[];
  chat: ChatFn;
  toolContext: Ctx;
  /** Defaults to the guest profile. */
  profile?: AgentProfile<Ctx>;
  /**
   * Facts from the support system (never from the chat), given to the model
   * as a second system message — e.g. the ticket's category.
   */
  contextNote?: string;
  onToolResult?: (toolName: string, result: unknown) => string | null;
  maxIterations?: number;
}): Promise<AgentOutcome> {
  const maxIterations = opts.maxIterations ?? MAX_TOOL_ITERATIONS;
  const profile = opts.profile ?? (GUEST_AGENT as unknown as AgentProfile<Ctx>);
  const reference = profile.reference?.();
  const messages: LoopMessage[] = [
    { role: "system", content: profile.systemPrompt },
    ...(reference ? [{ role: "system" as const, content: reference }] : []),
    ...(opts.contextNote ? [{ role: "system" as const, content: opts.contextNote }] : []),
    ...opts.turns.map((t): LoopMessage => ({ role: t.role, content: t.content })),
  ];
  const toolLog: ToolCallLogEntry[] = [];
  const usage: LoopUsage = { modelCalls: 0, promptTokens: 0, completionTokens: 0 };

  for (let iteration = 0; iteration <= maxIterations; iteration++) {
    trace("loop", `iteration ${iteration}: calling model`);
    let response: ChatResponse;
    try {
      response = await opts.chat(messages);
    } catch (err) {
      throw new AgentLoopError(err, { ...usage }, [...toolLog]);
    }
    usage.modelCalls++;
    usage.promptTokens += response.usage?.promptTokens ?? 0;
    usage.completionTokens += response.usage?.completionTokens ?? 0;
    usage.cachedTokens = (usage.cachedTokens ?? 0) + (response.usage?.cachedTokens ?? 0);
    if (response.model) usage.model = response.model;
    const toolCalls = response.toolCalls ?? [];

    if (toolCalls.length === 0) {
      const text = response.content?.trim();
      if (text && response.truncated) {
        // Half a sentence about someone's money is worse than a hand-off.
        trace("loop", "reply cut off at the token cap → escalate");
        return {
          kind: "escalate",
          reason: "The assistant's answer ran over its length limit.",
          code: handoffCode("cant_answer", toolLog),
          toolLog,
          usage,
        };
      }
      if (text) {
        trace("loop", "final reply", { length: text.length });
        return { kind: "reply", text, toolLog, usage };
      }
      trace("loop", "empty response from model → escalate");
      return {
        kind: "escalate",
        reason: "Model returned an empty response.",
        code: handoffCode("cant_answer", toolLog),
        toolLog,
        usage,
      };
    }

    if (iteration === maxIterations) {
      trace("loop", "max iterations reached → escalate");
      return {
        kind: "escalate",
        reason: "Unable to resolve after max tool calls.",
        code: handoffCode("cant_answer", toolLog),
        toolLog,
        usage,
      };
    }

    messages.push({ role: "assistant", content: response.content ?? "", toolCalls });

    for (const call of toolCalls) {
      const name = call.function.name;
      const args = parseArgs(call.function.arguments);
      trace("loop", `tool call: ${name}`, { args });

      if (name === "escalate_to_human") {
        const reason = argOf(escalateArgs.shape.reason, args, "reason") || "Model requested escalation.";
        const code = handoffCode(argOf(escalateArgs.shape.why, args, "why") || "cant_answer", toolLog);
        const reply = partialReplyOf(argOf(escalateArgs.shape.reply, args, "reply"));
        trace("loop", "escalate_to_human called by model", { reason, code, withReply: Boolean(reply.reply) });
        return { kind: "escalate", reason, code, ...reply, toolLog, usage };
      }

      const card = profile.cards && Object.hasOwn(profile.cards, name) ? profile.cards[name] : undefined;
      if (card) {
        const reply = partialReplyOf(argOf(cardArgs.shape.reply, args, "reply"));
        trace("loop", "card tool called by model", { name, card, withReply: Boolean(reply.reply) });
        return { kind: "card", card, ...reply, toolLog, usage };
      }

      const execution = await profile.executeTool(name, args, opts.toolContext);
      const result = execution.ok ? execution.result : { error: execution.error };
      toolLog.push(!execution.ok && execution.failed ? { name, args, result, failed: true } : { name, args, result });
      trace("loop", `tool result: ${name}`, execution.ok ? { ok: true, result } : { ok: false, error: execution.error });

      if (execution.ok && opts.onToolResult) {
        const forcedReason = opts.onToolResult(name, execution.result);
        if (forcedReason) {
          trace("loop", "rule-driven escalation forced", { name, reason: forcedReason });
          return { kind: "escalate", reason: forcedReason, code: "dispute", toolLog, usage };
        }
      }

      messages.push({
        role: "tool",
        name,
        content: JSON.stringify(result),
        toolCallId: call.id,
      });
    }
  }

  // Unreachable: the cap check above returns first. Kept for type totality.
  return {
    kind: "escalate",
    reason: "Unable to resolve after max tool calls.",
    code: handoffCode("cant_answer", toolLog),
    toolLog,
    usage,
  };
}

/**
 * A model call failed partway through a turn. Carries what the turn had
 * already spent and looked up, so the hand-off note and the usage record
 * (which the daily budget sums) still see it.
 */
export class AgentLoopError extends Error {
  constructor(
    cause: unknown,
    readonly usage: LoopUsage,
    readonly toolLog: ToolCallLogEntry[],
  ) {
    super(`Agent loop failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = "AgentLoopError";
  }
}

/**
 * Mistral's prompt-cache key for a conversation: requests with the same key
 * reuse the cached start of the prompt (system prompt, tools, earlier turns),
 * billed at a fraction. A stable id with no personal data in it, as Mistral
 * asks. Within one turn every tool round repeats the whole prompt, so even a
 * single question gets cache hits.
 */
export function promptCacheKey(conversationId: number): string {
  return `support-${conversationId}`;
}

/**
 * Cached prompt tokens from a Mistral usage block. The SDK doesn't type the
 * field yet but keeps unknown keys, so it arrives as the API sends it.
 */
export function cachedTokensOf(usage: unknown): number {
  const u = usage as Record<string, unknown> | null | undefined;
  const details = (u?.prompt_tokens_details ?? u?.promptTokensDetails) as Record<string, unknown> | null | undefined;
  const n = details?.cached_tokens ?? details?.cachedTokens;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
}

/** Production ChatFn backed by the Mistral SDK. */
export function mistralChat<Ctx>(
  profile: AgentProfile<Ctx> = GUEST_AGENT as unknown as AgentProfile<Ctx>,
  opts: { cacheKey?: string } = {},
): ChatFn {
  const client = new Mistral({ apiKey: env.mistralApiKey });
  const model = env.mistralModel;
  const tools = profile.toolSchemas();
  return async (messages) => {
    const response = await client.chat.complete(
      {
        model,
        messages: messages as never,
        tools: tools as never,
        toolChoice: "auto",
        maxTokens: MAX_REPLY_TOKENS,
        temperature: MODEL_TEMPERATURE,
        ...(opts.cacheKey ? { promptCacheKey: opts.cacheKey } : {}),
      },
      {
        timeoutMs: MODEL_TIMEOUT_MS,
        // Rides out a short blip (429, 5xx, a dropped connection); anything
        // longer fails the turn, and process.ts hands the guest to a person.
        retries: {
          strategy: "backoff",
          backoff: { initialInterval: 500, maxInterval: 4_000, exponent: 2, maxElapsedTime: 15_000 },
          retryConnectionErrors: true,
        },
      },
    );
    const choice = response.choices?.[0];
    const message = choice?.message;
    const content =
      typeof message?.content === "string"
        ? message.content
        : (message?.content ?? [])
            .map((chunk) => (chunk.type === "text" ? chunk.text : ""))
            .join("");
    const toolCalls = (message?.toolCalls ?? []).map((tc, i) => ({
      id: tc.id ?? `call_${i}`,
      function: {
        name: tc.function.name,
        arguments: tc.function.arguments as string | Record<string, unknown>,
      },
    }));
    return {
      content,
      toolCalls,
      truncated: choice?.finishReason === "length",
      model: response.model,
      usage: {
        promptTokens: response.usage?.promptTokens ?? 0,
        completionTokens: response.usage?.completionTokens ?? 0,
        cachedTokens: cachedTokensOf(response.usage),
      },
    };
  };
}
