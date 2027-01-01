import {
  isFailoverError,
  jsonSchema,
  NoOutputGeneratedError,
  promptCacheOptions,
  streamText,
  tool,
  withFailover,
  type Cooldowns,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
} from "@openbookings/ai";
import type { CachedTurn } from "@openbookings/db";
import type { z } from "zod";
import type { AssistantCard } from "@openbookings/support/assistant-card";
import type { HandoffReason } from "@openbookings/support/handoff-reason";
import { currentRules } from "../knowledge";
import { systemPrompt } from "./prompt";
import {
  cardArgs,
  escalateArgs,
  executeTool,
  guestToolSchemas,
  type ToolContext,
  type ToolExecutionResult,
} from "./tools";
import { trace } from "../trace";

export const MAX_TOOL_ITERATIONS = 5;

/**
 * Cap on everything a model writes in one call. Many models reason first and
 * that counts too (up to 5,140 tokens seen), so this is far above any answer:
 * it only stops a runaway. MAX_REPLY_CHARS limits the answer itself.
 */
export const MAX_OUTPUT_TOKENS = 6000;

/** A support reply is a few short paragraphs; a longer (or steered) one goes to a person. */
export const MAX_REPLY_CHARS = 2800;

/** One model call, retries included, may take this long before it counts as failed. */
export const MODEL_TIMEOUT_MS = 30_000;

/** When a model call counts as failed. `firstChunkMs`: nothing came at all. `chunkMs`: it went quiet halfway. */
export type CallLimits = { totalMs: number; firstChunkMs?: number; chunkMs?: number };

/**
 * Quick retries on the same model (429, 5xx, a dropped connection), with the
 * SDK's backoff, before the turn moves to the next configured model.
 */
export const MODEL_RETRIES = 2;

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
 * the part of the prompt served from the provider's prompt cache (billed at a
 * fraction); it is included in `promptTokens`, not on top of it.
 */
export type TokenUsage = { promptTokens: number; completionTokens: number; cachedTokens?: number };

export type ChatResponse = {
  content: string | null;
  toolCalls?: LoopToolCall[];
  usage?: TokenUsage;
  /** The model that actually answered, as the provider names it. */
  model?: string;
  /** The answer was cut off at MAX_OUTPUT_TOKENS, or is longer than MAX_REPLY_CHARS. */
  truncated?: boolean;
};

/** One model call. Injectable so the loop is unit-testable. `signal`: nobody waits for it any more. */
export type ChatFn = (messages: LoopMessage[], signal?: AbortSignal) => Promise<ChatResponse>;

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
   * the prompt: the same on every turn, so the provider's prompt cache keeps it.
   * The host profile gives the help docs' contents (src/knowledge).
   */
  reference?: () => string | undefined;
  /**
   * Signal tools that end the turn with a fixed card instead of an answer:
   * tool name → card. Like escalate_to_human, they never execute; a profile
   * without one can't end a turn that way, whatever the model calls.
   */
  cards?: Readonly<Record<string, AssistantCard>>;
  toolSchemas: () => ReturnType<typeof guestToolSchemas>;
  executeTool: (name: string, args: unknown, ctx: Ctx) => Promise<ToolExecutionResult>;
};

export const GUEST_AGENT: AgentProfile<ToolContext> = {
  name: "guest",
  // Read per conversation: the rules change on a date, without a restart.
  get systemPrompt() {
    return systemPrompt(currentRules());
  },
  toolSchemas: guestToolSchemas,
  executeTool,
};

/**
 * What one turn cost: model calls made, the tokens they used, and the model
 * that served them: `model` as the provider named it, `modelRef` as configured
 * in AI_MODELS (`<provider>:<model id>`).
 */
export type LoopUsage = TokenUsage & { modelCalls: number; model?: string | null; modelRef?: string | null };

export type AgentOutcome = (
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
    }
) & {
  /**
   * Lookups made by earlier attempts at this turn, on models that then failed
   * (runTurn). They belong in the usage record and the hand-off note, but not
   * in `toolLog`: the model that answered never saw them, so they must not
   * vouch for the amounts in its answer.
   */
  earlierAttempts?: ToolCallLogEntry[];
};

/** A signal tool's optional partial answer: trimmed, or absent when empty. */
function partialReplyOf(reply: string | undefined): { reply?: string } {
  const text = reply?.trim();
  return text && text.length <= MAX_REPLY_CHARS ? { reply: text } : {};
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


/**
 * The function-calling loop: conversation + tool schemas → execute returned
 * tool calls → feed results back → repeat until final text, escalation, or
 * the iteration cap (which itself escalates — never fail silent).
 *
 * `onToolResult` is the rule-driven escalation hook: called with every
 * successful tool result (its `facts`, when the tool gave them); returning a
 * string forces escalation with that reason.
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
        trace("loop", "reply over its length limit → escalate");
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
        reason: "The assistant gave no answer.",
        code: handoffCode("cant_answer", toolLog),
        toolLog,
        usage,
      };
    }

    if (iteration === maxIterations) {
      trace("loop", "max iterations reached → escalate");
      return {
        kind: "escalate",
        reason: "The assistant couldn't find the answer.",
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
        const forcedReason = opts.onToolResult(name, execution.facts ?? execution.result);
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
    reason: "The assistant couldn't find the answer.",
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
 * The prompt-cache key for a conversation: requests with the same key reuse
 * the cached start of the prompt (system prompt, tools, earlier turns), billed
 * at a fraction. Mistral supports it; other providers ignore it. A stable id
 * with no personal data in it, as Mistral asks. Within one turn every tool
 * round repeats the whole prompt, so even a single question gets cache hits.
 */
export function promptCacheKey(conversationId: number): string {
  return `support-${conversationId}`;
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
 * The loop's messages in the AI SDK's shape. System messages become the
 * call's instructions (the SDK refuses them inside `messages`); a tool result
 * is sent as the JSON text the tool returned.
 */
export function toModelMessages(messages: LoopMessage[]): { instructions: string[]; messages: ModelMessage[] } {
  const instructions: string[] = [];
  const out: ModelMessage[] = [];
  const toolNames = new Map<string, string>();
  for (const m of messages) {
    if (m.role === "system") {
      instructions.push(m.content);
    } else if (m.role === "user") {
      out.push({ role: "user", content: m.content });
    } else if (m.role === "assistant") {
      const calls = m.toolCalls ?? [];
      if (calls.length === 0) {
        out.push({ role: "assistant", content: m.content });
        continue;
      }
      for (const c of calls) toolNames.set(c.id, c.function.name);
      out.push({
        role: "assistant",
        content: [
          ...(m.content ? [{ type: "text" as const, text: m.content }] : []),
          ...calls.map((c) => ({
            type: "tool-call" as const,
            toolCallId: c.id,
            toolName: c.function.name,
            input: parseArgs(c.function.arguments),
          })),
        ],
      });
    } else if (m.role === "tool") {
      out.push({
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: m.toolCallId,
            toolName: toolNames.get(m.toolCallId) ?? m.name,
            output: { type: "text", value: m.content },
          },
        ],
      });
    }
  }
  return { instructions, messages: out };
}

/** A profile's tool declarations as AI SDK tools. No `execute`: the loop runs them. */
function sdkTools(schemas: ReturnType<typeof guestToolSchemas>): ToolSet {
  return Object.fromEntries(
    schemas.map((s) => [s.function.name, tool({ description: s.function.description, inputSchema: jsonSchema(s.function.parameters) })]),
  );
}

/**
 * The production ChatFn: one call to `model` through the AI SDK. The model
 * comes from @openbookings/ai (AI_MODELS), never from a string.
 *
 * Streamed only to see whether the model is still at work: a slow answer gets
 * its time and a dead one doesn't. The answer comes back whole, once the model
 * says it is done, or not at all.
 */
export function modelChat<Ctx>(
  model: LanguageModel,
  profile: Pick<AgentProfile<Ctx>, "toolSchemas"> = GUEST_AGENT as unknown as AgentProfile<Ctx>,
  /**
   * `mustCall`: the answer is a tool call (a form to fill in), never text.
   * `thinking`: the model's own default when left out; only Mistral models with a choice get it.
   */
  opts: { cacheKey?: string; mustCall?: boolean; limits?: CallLimits; thinking?: "high" } = {},
): ChatFn {
  const tools = sdkTools(profile.toolSchemas());
  return async (loopMessages, signal) => {
    const { instructions, messages } = toModelMessages(loopMessages);
    let failed: unknown;
    const stream = streamText({
      model,
      instructions: instructions.map((content) => ({ role: "system" as const, content })),
      messages,
      tools,
      toolChoice: opts.mustCall ? "required" : "auto",
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      maxRetries: MODEL_RETRIES,
      abortSignal: signal,
      timeout: opts.limits ?? { totalMs: MODEL_TIMEOUT_MS },
      providerOptions: { mistral: { ...promptCacheOptions(opts.cacheKey)?.mistral, ...(opts.thinking && { reasoningEffort: opts.thinking }) } },
      // The SDK would log it, request and all, and reject with a vaguer error.
      onError: ({ error }) => {
        failed ??= error;
      },
    });
    const [text, toolCalls, finishReason, response, usage] = await Promise.all([
      stream.text,
      stream.toolCalls,
      stream.finishReason,
      stream.response,
      stream.usage,
    ]).catch((err) => {
      throw failed ?? err;
    });
    if (failed) throw failed;
    // A connection that drops halfway ends as "other", with half the text as if it were the answer.
    if (finishReason === "error" || finishReason === "other") {
      throw new NoOutputGeneratedError({ message: `The model stopped before it was done (${finishReason}).` });
    }
    return {
      content: text,
      toolCalls: toolCalls.map((tc) => ({
        id: tc.toolCallId,
        function: { name: tc.toolName, arguments: (tc.input ?? {}) as Record<string, unknown> },
      })),
      truncated: finishReason === "length" || finishReason === "content-filter" || text.length > MAX_REPLY_CHARS,
      model: response.modelId,
      usage: {
        promptTokens: usage.inputTokens ?? 0,
        completionTokens: usage.outputTokens ?? 0,
        cachedTokens: usage.inputTokenDetails.cacheReadTokens ?? 0,
      },
    };
  };
}

const NO_USAGE = (): LoopUsage => ({ modelCalls: 0, promptTokens: 0, completionTokens: 0 });

function addUsage(into: LoopUsage, from: LoopUsage): void {
  into.modelCalls += from.modelCalls;
  into.promptTokens += from.promptTokens;
  into.completionTokens += from.completionTokens;
  into.cachedTokens = (into.cachedTokens ?? 0) + (from.cachedTokens ?? 0);
}

/**
 * One turn on one model, with failover between turns' worth of work.
 *
 * Every call in a turn goes to the same model: models don't accept each
 * other's tool-call ids (Mistral wants exactly 9 letters and digits), so a
 * turn never mixes them. The conversation's model (`preferred`, the model its
 * last turn used) goes first; when it fails with a provider error (429, 5xx,
 * a timeout, a refused key), the whole turn runs again on the next model.
 * That is safe because every tool is a read-only lookup. The tokens spent on
 * the failed attempt still count toward the budgets, and its lookups come
 * back in `earlierAttempts` for the record and the hand-off note.
 */
export async function runTurn<Ctx>(
  opts: Omit<Parameters<typeof runAgentLoop<Ctx>>[0], "chat"> & {
    /** The configured models, in order, each with its ChatFn. */
    models: Array<{ ref: string; chat: ChatFn }>;
    /** The model this conversation is on (its last turn's model_ref). */
    preferred?: string | null;
    /** Which models just failed; the process-wide list when left out. */
    cooldowns?: Cooldowns;
  },
): Promise<AgentOutcome> {
  const { models, preferred, cooldowns, ...loopOpts } = opts;
  const spent = NO_USAGE();
  const abandoned: ToolCallLogEntry[] = [];
  let lastTried: string | null = null;
  try {
    const { value: outcome, entry } = await withFailover(
      models,
      async (m) => {
        lastTried = m.ref;
        try {
          return await runAgentLoop({ ...loopOpts, chat: m.chat });
        } catch (err) {
          if (err instanceof AgentLoopError) {
            addUsage(spent, err.usage);
            abandoned.push(...err.toolLog);
          }
          throw err;
        }
      },
      {
        preferred,
        cooldowns,
        shouldFailOver: (err) => err instanceof AgentLoopError && isFailoverError(err.cause),
        causeOf: (err) => (err instanceof AgentLoopError ? err.cause : err),
      },
    );
    addUsage(outcome.usage, spent);
    outcome.usage.modelRef = entry.ref;
    if (abandoned.length > 0) outcome.earlierAttempts = abandoned;
    return outcome;
  } catch (err) {
    if (!(err instanceof AgentLoopError)) throw err;
    // Every model failed, or one failed in a way the next would too. `spent`
    // and `abandoned` already hold every attempt's usage and lookups.
    throw new AgentLoopError(err.cause, { ...spent, model: err.usage.model, modelRef: lastTried }, abandoned);
  }
}
