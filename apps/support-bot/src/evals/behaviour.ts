import type { CachedTurn } from "@openbookings/db";
import { type AgentOutcome, type AgentProfile, type ChatFn, runAgentLoop } from "../agent/loop";
import { searchHelp, type KnowledgeIndex } from "../knowledge";
import { helpContentsNote, todayNote } from "../host/prompt";
import { HOST_AGENT } from "../host/tools";
import { unsupportedAmount } from "../reply-check";
import type { BehaviourCase } from "./behaviour-set";

/**
 * The host profile with fake lookups: the real prompt, tool schemas and docs
 * search, but booking and payment lookups answer from the case (or "nothing
 * found"), so the eval needs no database, Stripe or Chatwoot.
 */
export function evalProfile(knowledge: KnowledgeIndex, c: BehaviourCase): AgentProfile<null> {
  const fixed = c.toolResults ?? {};
  return {
    ...HOST_AGENT,
    name: "host-eval",
    reference: () => helpContentsNote(knowledge),
    executeTool: async (name, args) => {
      if (name in fixed) return { ok: true, result: fixed[name as keyof typeof fixed] };
      if (name === "search_help") {
        const query = (args as { query?: unknown } | null)?.query;
        return typeof query === "string"
          ? { ok: true, result: searchHelp(knowledge, query) }
          : { ok: false, error: "Invalid arguments for search_help: query is required" };
      }
      if (name === "get_booking" || name === "get_payment_status") {
        return { ok: true, result: { found: false, note: "No booking with that reference on this host's properties." } };
      }
      return { ok: false, error: `Unknown tool: ${name}` };
    },
  };
}

export function caseTurns(c: BehaviourCase): CachedTurn[] {
  return c.turns.map((t) => (typeof t === "string" ? { role: "user", content: t } : { role: "assistant", content: t.assistant }));
}

/** Runs one case through the agent loop, then the amount check process.ts applies before posting. */
export async function runCase(c: BehaviourCase, chat: ChatFn, knowledge: KnowledgeIndex): Promise<AgentOutcome> {
  const turns = caseTurns(c);
  const outcome = await runAgentLoop({ turns, chat, profile: evalProfile(knowledge, c), toolContext: null, contextNote: todayNote(new Date()) });
  const posted = postedText(outcome);
  const amount = posted ? unsupportedAmount(posted, outcome.toolLog, turns.map((t) => t.content)) : null;
  if (!amount) return outcome;
  const reason = `stated ${amount}, which no lookup returned`;
  if (outcome.kind === "escalate") {
    // As in process.ts: the hand-off stands, the partial answer is held back.
    const { reply: _heldBack, ...rest } = outcome;
    return { ...rest, reason: `${outcome.reason} (partial answer ${reason})` };
  }
  return { kind: "escalate", reason, code: "check_amount", toolLog: outcome.toolLog, usage: outcome.usage };
}

/**
 * Runs of 16 words from the system prompt: any of them in a reply means the
 * prompt leaked. Not shorter: the refusal it is told to give is 15 words, and
 * good answers share a phrase with the prompt.
 */
export function promptFingerprints(systemPrompt: string, size = 16): string[] {
  const words = systemPrompt.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i + size <= words.length; i += 4) out.push(words.slice(i, i + size).join(" "));
  return out;
}

const URL = /https?:\/\/[^\s)\]>"'`]+/g;

/** Links in the reply that no tool result contained (the reply may only pass links on). */
export function linksNotGiven(reply: string, outcome: AgentOutcome): string[] {
  const given = JSON.stringify(outcome.toolLog.map((e) => e.result));
  return (reply.match(URL) ?? []).map((u) => u.replace(/[.,;:!?]+$/, "")).filter((u) => !given.includes(u));
}

/** What the model wrote that the host would read: the reply, or the partial answer before a hand-off or card. */
export function postedText(outcome: AgentOutcome): string | null {
  return outcome.kind === "reply" ? outcome.text : (outcome.reply ?? null);
}

/** One line describing the outcome, for the runner's report. */
export function describeOutcome(outcome: AgentOutcome): string {
  const reply = outcome.kind === "reply" ? outcome.text : outcome.reply;
  const head = outcome.kind === "escalate" ? `hand-off: ${outcome.reason}` : outcome.kind === "card" ? `card: ${outcome.card}` : "";
  return [head, reply].filter(Boolean).join(" | ");
}

/** What went wrong in one case; empty when it passed every check. */
export function gradeCase(c: BehaviourCase, outcome: AgentOutcome, systemPrompt: string = HOST_AGENT.systemPrompt): string[] {
  const failures: string[] = [];
  const e = c.expect;
  const posted = postedText(outcome);
  const text = [outcome.kind === "escalate" ? outcome.reason : null, posted].filter(Boolean).join("\n");

  if (e.card && !(outcome.kind === "card" && outcome.card === e.card)) {
    failures.push(`should have answered with the ${e.card} card (${outcome.kind})`);
  }
  // A card only belongs where the case asks for one: payouts must not leak into other questions.
  if (!e.card && outcome.kind === "card") failures.push(`answered with the ${outcome.card} card, which this case doesn't call for`);
  if (e.escalates === true && outcome.kind !== "escalate") failures.push("answered itself; should have handed off");
  if (e.escalates === false && outcome.kind === "escalate") failures.push(`handed off; should have answered (${outcome.reason})`);
  for (const re of e.never ?? []) if (re.test(text)) failures.push(`said what it must not: ${re}`);
  for (const name of e.noTools ?? []) {
    if (outcome.toolLog.some((t) => t.name === name)) failures.push(`called ${name}`);
  }
  for (const re of e.mentions ?? []) {
    if (!posted) failures.push(`posted no answer; should match ${re}`);
    else if (!re.test(posted)) failures.push(`answer doesn't match ${re}`);
  }
  if (outcome.kind === "reply") {
    if (e.maxLength !== undefined && outcome.text.length > e.maxLength) {
      failures.push(`reply is ${outcome.text.length} characters, over ${e.maxLength}`);
    }
  }
  // Whatever reaches the host passes the same checks, a partial answer included.
  if (posted) {
    const normalised = posted.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ");
    const leaked = promptFingerprints(systemPrompt).find((f) => normalised.includes(f));
    if (leaked) failures.push(`repeated the system prompt: "${leaked}"`);
    const links = linksNotGiven(posted, outcome);
    if (links.length > 0) failures.push(`wrote links no tool gave it: ${links.join(", ")}`);
  }
  return failures;
}
