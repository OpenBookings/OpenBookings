import type { CachedTurn } from "@openbookings/db";
import { AgentLoopError, runTurn, type AgentOutcome, type AgentProfile, type ChatFn, type LoopUsage } from "../../agent/loop";
import type { HandoffLanguage } from "../../handoff-message";
import { helpContentsNote } from "../prompt";
import { lineLanguage } from "./fixed-lines";
import { askForm, readingSchema, readMessages, type QuestionKind } from "./reading";
import { fillRoom, renderRoom, type Room } from "./room";

/** A configured model, as each step of the turn calls it. */
export type RoyModel = { ref: string; read: ChatFn; write: ChatFn };

/** What a host turn came to, and what the host asked (codes only, for the turn's record). */
export type HostOutcome = AgentOutcome & { questionKinds: QuestionKind[]; room?: Room };

export type HostTurn<Ctx> = {
  turns: CachedTurn[];
  models: RoyModel[];
  /** The model the ticket's last turn was on. */
  preferred?: string | null;
  profile: AgentProfile<Ctx>;
  toolContext: (language: HandoffLanguage) => Ctx;
  contents: { contents(): string };
  /** Today, and what the ticket says it is about. */
  contextNote: string;
  linkedBooking?: string | null;
  onToolResult?: (name: string, result: unknown) => string | null;
  onError?: (err: unknown) => void;
};

/** Code decides these; Roy writes nothing for them. */
const NOT_ROYS: ReadonlySet<QuestionKind> = new Set(["person", "payout"]);

/** Read the message, fill its room, and let Roy answer from it. */
export async function answerHost<Ctx>(o: HostTurn<Ctx>): Promise<HostOutcome> {
  const usage: LoopUsage = { modelCalls: 0, promptTokens: 0, completionTokens: 0 };
  const reading = await askForm(
    o.models.map((m) => ({ ref: m.ref, chat: m.read })),
    readMessages(o.turns, helpContentsNote(o.contents), o.contextNote),
    readingSchema,
    { usage, preferred: o.preferred, onError: o.onError ?? (() => {}) },
  );
  if (!reading) {
    return { kind: "escalate", reason: "The assistant couldn't work out what the host asks.", code: "cant_answer", toolLog: [], usage, questionKinds: [] };
  }
  const questionKinds = [...new Set(reading.questions.map((q) => q.kind))];

  const ctx = o.toolContext(lineLanguage(reading.language));
  const room = await fillRoom(reading, {
    execute: (name, args) => o.profile.executeTool(name, args, ctx),
    onToolResult: o.onToolResult,
    linkedBooking: o.linkedBooking,
    conversation: o.turns.map((t) => t.content),
  });

  const asksPerson = reading.questions.some((q) => q.kind === "person");
  const handOff: Room["handOff"] = room.handOff ?? (asksPerson ? { reason: "The host asks for a person.", code: "asked_for_person" } : null);
  const payout = reading.questions.some((q) => q.kind === "payout");
  const open = room.questions.filter((q) => !q.settled && !NOT_ROYS.has(q.kind));
  const fixed = room.fixed.join("\n\n");
  const done = { questionKinds, room };

  /** What goes out, with what code itself has to say around Roy's `text`. */
  const send = (text: string, rest: { toolLog: AgentOutcome["toolLog"]; usage: LoopUsage }): HostOutcome => {
    const reply = [fixed, text].filter(Boolean).join("\n\n");
    if (handOff) return { kind: "escalate", ...handOff, ...(reply && { reply }), ...rest, ...done };
    if (payout) return { kind: "card", card: "stripe_payouts", ...(reply && { reply }), ...rest, ...done };
    return { kind: "reply", text: reply, ...rest, ...done };
  };

  // Nothing Roy says can stand next to a dispute or a lookup that broke.
  if (open.length === 0 || room.handOff?.code === "dispute" || room.handOff?.code === "lookup_failed") return send("", { toolLog: room.log, usage });

  let outcome: AgentOutcome;
  try {
    outcome = await runTurn({
      turns: o.turns,
      models: o.models.map((m) => ({ ref: m.ref, chat: m.write })),
      preferred: o.preferred,
      profile: o.profile,
      toolContext: ctx,
      contextNote: `${o.contextNote}\n\n${renderRoom(room)}`,
      onToolResult: o.onToolResult,
    });
  } catch (err) {
    if (!(err instanceof AgentLoopError)) throw err;
    throw new AgentLoopError(err.cause, sum(usage, err.usage), [...room.log, ...err.toolLog]);
  }
  const rest = { toolLog: [...room.log, ...outcome.toolLog], usage: sum(usage, outcome.usage), earlierAttempts: outcome.earlierAttempts };
  if (outcome.kind === "reply") return send(outcome.text, rest);
  const reply = [fixed, outcome.reply].filter(Boolean).join("\n\n");
  if (outcome.kind === "card" && handOff) return send(outcome.reply ?? "", rest);
  return { ...outcome, ...(reply && { reply }), ...rest, ...done };
}

function sum(a: LoopUsage, b: LoopUsage): LoopUsage {
  return {
    ...b,
    modelCalls: a.modelCalls + b.modelCalls,
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    cachedTokens: (a.cachedTokens ?? 0) + (b.cachedTokens ?? 0),
  };
}
