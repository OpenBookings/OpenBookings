import type { CachedTurn } from "@openbookings/db";
import { AgentLoopError, runTurn, type AgentOutcome, type AgentProfile, type ChatFn, type LoopUsage } from "../../agent/loop";
import type { HandoffLanguage } from "../../handoff-message";
import { helpContentsNote, SUPPORT_TEAM_MARKER } from "../prompt";
import { checkReply, type Finding, type ReplyCheck } from "./checks";
import { fixedLines, lineLanguage } from "./fixed-lines";
import { place, requiredFacts } from "./place";
import { askForm, countUsage, readingSchema, readMessages, royCooldowns, type HostModel, type QuestionKind, splitTurns } from "./reading";
import { fillRoom, lookUpInto, renderRoom, type Room } from "./room";
import { checkMessages, findingsOf, readAgain, type Verdict } from "./second-reader";

/** A configured model, as each step of the turn calls it. */
export type RoyModel = { ref: string; read: ChatFn; write: ChatFn };

/** What the turn's record and the note for the team say about how the answer came about. */
export type HostRecord = {
  questionKinds: QuestionKind[];
  /** Replies Roy wrote. */
  tries: number;
  /** Which checks sent one back, in order: codes only. */
  rejectedBy: ReplyCheck[];
  /** The last reply that didn't go out, and why. For the note only. */
  rejected?: { reply: string; why: string };
  room?: Room;
  /** The second reader found that this room fits the question. */
  roomConfirmed: boolean;
};
export type HostOutcome = AgentOutcome & HostRecord;

/** Three tries in all: the first, and two with the reason the last one was sent back. */
export const MAX_TRIES = 3;
/** Lookups per try. The room holds most of it already. */
const TOOL_ROUNDS = 2;
/** One model call on a host ticket, retries included. After it the next model takes over. */
export const ROY_CALL_TIMEOUT_MS = 12_000;
/** No new try after this, and a hand-off at the last: a host is waiting. */
export const TURN_TIMES = { lastTryMs: 25_000, turnMs: 45_000 };

export type HostTurn<Ctx> = {
  turns: CachedTurn[];
  models: RoyModel[];
  /** The second reader's, in the order to try them. */
  checkers: HostModel[];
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
  times?: typeof TURN_TIMES;
};

/** Code decides these; Roy writes nothing for them. */
const NOT_ROYS: ReadonlySet<QuestionKind> = new Set(["person", "payout"]);
const join = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join("\n\n");

/** What the turn has come to so far, also when time runs out halfway. */
type State = HostRecord & { usage: LoopUsage; rooms: Room[] };

/** Read the message, fill its room, let Roy answer from it, and check that answer before it goes out. */
export async function answerHost<Ctx>(o: HostTurn<Ctx>): Promise<HostOutcome> {
  const times = o.times ?? TURN_TIMES;
  const state: State = {
    questionKinds: [],
    tries: 0,
    rejectedBy: [],
    roomConfirmed: false,
    usage: { modelCalls: 0, promptTokens: 0, completionTokens: 0 },
    rooms: [],
  };
  const late = Symbol();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = new AbortController();
  const work = run(o, state, Date.now() + times.lastTryMs, over.signal);
  // What it comes to once time is up is dropped.
  work.catch(() => {});
  try {
    const outcome = await Promise.race([work, new Promise<typeof late>((r) => (timer = setTimeout(() => r(late), times.turnMs)))]);
    const result: Decision =
      outcome === late ? { kind: "escalate", reason: "The assistant ran out of time.", code: "unavailable" } : outcome;
    const { rooms, usage, ...record } = state;
    return { ...result, toolLog: rooms.flatMap((r) => r.log), usage: { ...usage }, ...record };
  } finally {
    clearTimeout(timer);
    over.abort();
  }
}

type Decision = AgentOutcome extends infer T ? (T extends unknown ? Omit<T, "toolLog" | "usage" | "earlierAttempts"> : never) : never;

async function run<Ctx>(o: HostTurn<Ctx>, s: State, lastTryAt: number, over: AbortSignal): Promise<Decision> {
  const onError = (err: unknown) => {
    if (!over.aborted) o.onError?.(err);
  };
  /** One of Roy's models: no call once the turn is over. */
  const until = (chat: ChatFn): ChatFn => async (messages) => {
    if (over.aborted) throw new Error("The turn is over.");
    return chat(messages, over);
  };
  const readers = o.models.map((m) => ({ ref: m.ref, chat: until(m.read) }));
  const checkers = o.checkers.map((m) => ({ ref: m.ref, chat: until(m.chat) }));
  // Counted as each call comes back, so a turn that runs out of time has them all.
  const writers = o.models.map((m) => ({
    ref: m.ref,
    chat: async (...[messages]: Parameters<ChatFn>) => {
      const response = await until(m.write)(messages);
      countUsage(s.usage, response);
      return response;
    },
  }));
  /** What the host already got in this ticket. */
  const said = o.turns.filter((t) => t.role === "assistant").map((t) => t.content).join("\n\n");

  const colleague = o.turns.filter((t) => t.role === "assistant" && t.content.startsWith(SUPPORT_TEAM_MARKER)).map((t) => t.content).join("\n\n");

  /** Steps 1 and 2. `wrong`: why the second reader said the last room was about something else. */
  const enter = async (wrong?: string): Promise<Room | null> => {
    s.roomConfirmed = false;
    s.room = undefined;
    const note = wrong ? `${o.contextNote}\n\nAn earlier reading of these messages was wrong. What a checker said about it: ${wrong}\nRead them again.` : o.contextNote;
    const reading = await askForm(
      readers,
      readMessages(o.turns, helpContentsNote(o.contents), note),
      readingSchema,
      { usage: s.usage, preferred: o.preferred, onError },
    );
    if (!reading) return null;
    s.questionKinds = [...new Set([...s.questionKinds, ...reading.questions.map((q) => q.kind)])];
    const ctx = o.toolContext(lineLanguage(reading.language));
    const room = await fillRoom(reading, {
      execute: (name, args) => o.profile.executeTool(name, args, ctx),
      onToolResult: o.onToolResult,
      linkedBooking: o.linkedBooking,
      conversation: o.turns.map((t) => t.content),
      asked: splitTurns(o.turns).asked,
      // From the start: what was looked up before time ran out is for the person who takes over.
      onRoom: (r) => {
        s.rooms.push(r);
        s.room = r;
      },
    });
    return room;
  };

  const read = (room: Room, reply: string, after: string | null) =>
    readAgain(checkers, checkMessages(o.turns, room, reply, { contextNote: o.contextNote, after }), { usage: s.usage, onError });

  let room = await enter();
  let reread = false;
  let rejectedIn: Room | null = null;
  for (;;) {
    if (!room) return { kind: "escalate", reason: "The assistant couldn't work out what the host asks.", code: "cant_answer" };
    const plan = planOf(room);
    // Nothing Roy says can stand next to a dispute or a lookup that broke.
    if (plan.open.length === 0 || room.handOff?.code === "dispute" || room.handOff?.code === "lookup_failed") return plan.send("");
    if (s.tries > 0 && (s.tries >= MAX_TRIES || Date.now() > lastTryAt)) return giveUp(room);

    s.tries++;
    let written: AgentOutcome;
    try {
      written = await write(room);
    } catch (err) {
      // No model can write now. What was read before still counts, and so do the lines.
      if (!(err instanceof AgentLoopError)) throw err;
      onError(err.cause);
      Object.assign(s.usage, { model: err.usage.model, modelRef: err.usage.modelRef });
      return linesFirst(room, { reason: "The assistant could not answer (the language model failed or timed out).", code: "unavailable" }, await readLines(room));
    }
    if (written.kind === "escalate" && (written.code === "dispute" || written.code === "lookup_failed")) {
      return { kind: "escalate", reason: written.reason, code: written.code, ...(plan.fixed && { reply: plan.fixed }) };
    }
    if (written.kind === "escalate" && !written.reply) {
      // He hands off: what code calculated is still worth having, once it is read.
      return linesFirst(room, { reason: written.reason, code: written.code }, await readLines(room));
    }
    const draft = (written.kind === "reply" ? written.text : written.reply) ?? "";

    // Before a hand-off a person takes the rest; the payout card answers only what is about payouts.
    const complete = written.kind !== "escalate" && plan.after !== HANDED_OFF;
    const placed = place(draft, room, said);
    let findings: Finding[] = checkReply(placed, room, { today: o.contextNote, complete, card: written.kind === "card", said, colleague });
    if (findings.length === 0) {
      const after = written.kind === "escalate" ? HANDED_OFF : written.kind === "card" ? CARD : plan.after;
      const v = await read(room, join(plan.fixed, placed.text), after);
      if (!v) return unread(room);
      if (colleague && !v.agrees_with_colleague) return againstColleague(room, placed.text, v);
      if (!v.room_fits) {
        reject([{ check: "wrong_room", say: v.why ?? "The room is about something else than the host asks." }], placed.text);
        // The same wrong reading twice: no answer from this room can be right.
        if (reread) return plan.handOff("The lookups for this answer don't fit what the host asks. The calculation is unchecked.", "cant_answer");
        reread = true;
        room = await enter(v.why);
        continue;
      }
      s.roomConfirmed = true;
      findings = findingsOf(v, complete);
      if (findings.length === 0) {
        if (written.kind === "escalate") return { kind: "escalate", reason: written.reason, code: written.code, reply: join(plan.fixed, placed.text) };
        if (written.kind === "card" && !plan.after) {
          const reply = join(plan.fixed, placed.text);
          return { kind: "card", card: written.card, ...(reply && { reply }) };
        }
        return plan.send(placed.text);
      }
    }
    reject(findings, placed.text);
  }

  /** One try: Roy's own loop, with the room and what was wrong with the last draft. */
  async function write(room: Room): Promise<AgentOutcome> {
    // A draft from a room that was wrong teaches nothing about this one.
    const again =
      s.rejected && rejectedIn === room
        ? `Your last draft for this message was not sent. Write the whole reply again.\nWhat was wrong:\n${s.rejected.why}\n\nThe draft, as the host would have read it:\n${s.rejected.reply}`
        : "";
    const outcome = await runTurn({
      turns: o.turns,
      models: writers,
      preferred: o.preferred,
      cooldowns: royCooldowns,
      profile: { ...o.profile, executeTool: (name, args, ctx: Ctx) => lookUpInto(room, (n, a) => o.profile.executeTool(n, a, ctx))(name, args) },
      toolContext: o.toolContext(room.language),
      contextNote: join(o.contextNote, renderRoom(room), again),
      onToolResult: o.onToolResult,
      maxIterations: TOOL_ROUNDS,
    });
    Object.assign(s.usage, { model: outcome.usage.model, modelRef: outcome.usage.modelRef });
    return outcome;
  }

  function reject(findings: Finding[], reply: string) {
    s.rejectedBy.push(...findings.map((f) => f.check));
    rejectedIn = room;
    s.rejected = { reply, why: findings.map((f) => `- ${f.say}`).join("\n") };
  }

  function unread(room: Room): Decision {
    return planOf(room).handOff("Nobody could check the assistant's answer: the second reader didn't respond. The calculation is unchecked.", "unavailable");
  }

  function againstColleague(room: Room, reply: string, v: Verdict): Decision {
    reject([{ check: "colleague", say: v.why ?? "It goes against what a colleague told the host." }], reply);
    return planOf(room).handOff("A colleague told the host something else than the calculation or the rules say.", "check_amount");
  }

  /**
   * The calculated lines on their own, once the room is known to fit. Null when they can't go out.
   * `whole`: they would be the whole answer, so they are read as one, without a person taking the rest.
   */
  async function readLines(room: Room, whole: { answersAll?: boolean } | null = null): Promise<string | null> {
    const lines = requiredFacts(room, [], said);
    if (lines.length === 0) return null;
    const bookings = [...new Set(lines.map((l) => l.of.booking))].join(", ");
    const text = `${fixedLines(room.language).opening(bookings)}\n\n${lines.map((l) => `- ${l.text}`).join("\n")}`;
    if (s.roomConfirmed && !whole) return text;
    const v = await read(room, text, whole ? null : HANDED_OFF);
    // The room was found to fit before: without a new verdict the lines can still go before a hand-off.
    if (!v && s.roomConfirmed) return text;
    if (!v?.room_fits || !v.supported || (colleague && !v.agrees_with_colleague)) return null;
    s.roomConfirmed = true;
    if (whole) whole.answersAll = v.all_answered;
    return text;
  }

  /** A hand-off, after the calculated lines when those may go out. */
  function linesFirst(room: Room, why: { reason: string; code: HandoffCode }, text: string | null): Decision {
    const plan = planOf(room);
    const unchecked = !text && room.facts.length > 0 && !s.roomConfirmed ? " The calculation is unchecked." : "";
    const reply = join(plan.fixed, text ?? "");
    return { kind: "escalate", reason: `${why.reason}${unchecked}`, code: why.code, ...(reply && { reply }) };
  }

  /** Out of tries or time. */
  async function giveUp(room: Room): Promise<Decision> {
    const plan = planOf(room);
    const [only] = plan.open;
    const alone = plan.open.length === 1 && only!.kind === "booking_money" && (only!.situation ?? "none") !== "none" && !plan.after;
    const whole: { answersAll?: boolean } | null = alone ? {} : null;
    const text = await readLines(room, whole);
    if (text && whole?.answersAll) return plan.send(text);
    const figure = s.rejectedBy.some((c) => c === "number" || c === "own_sum");
    return linesFirst(room, { reason: "The assistant's answers didn't pass the checks.", code: figure ? "check_amount" : "cant_answer" }, text);
  }
}

type HandoffCode = Extract<AgentOutcome, { kind: "escalate" }>["code"];
const HANDED_OFF = "the ticket goes to a person of the support team, who takes what the reply leaves open.";
const CARD = "a fixed message about payouts follows, which answers any question about payouts.";

/** What code itself does with this message, around what Roy writes. */
function planOf(room: Room) {
  const asksPerson = room.questions.some((q) => q.kind === "person");
  const handOff: Room["handOff"] = room.handOff ?? (asksPerson ? { reason: "The host asks for a person.", code: "asked_for_person" } : null);
  const payout = room.questions.some((q) => q.kind === "payout");
  const fixed = join(...room.fixed);
  return {
    open: room.questions.filter((q) => !q.settled && !NOT_ROYS.has(q.kind)),
    fixed,
    /** What follows the reply, or null when the reply is the whole answer. */
    after: handOff ? HANDED_OFF : payout ? CARD : null,
    send(text: string): Decision {
      const reply = join(fixed, text);
      if (handOff) return { kind: "escalate", ...handOff, ...(reply && { reply }) };
      if (payout) return { kind: "card", card: "stripe_payouts", ...(reply && { reply }) };
      return { kind: "reply", text: reply };
    },
    /** Nothing of the answer goes out, only what code wrote itself. */
    handOff: (reason: string, code: HandoffCode): Decision => ({ kind: "escalate", reason, code, ...(fixed && { reply: fixed }) }),
  };
}
