import type { CachedTurn } from "@openbookings/db";
import { bookingReference } from "@openbookings/db/booking-reference";
import type { AgentOutcome, AgentProfile, ChatFn } from "../agent/loop";
import { searchHelp, searchHelpForBooking, type KnowledgeIndex } from "../knowledge";
import { paymentView } from "../amounts";
import type { HandoffLanguage } from "../handoff-message";
import { answerHost, type HostOutcome, type RoyModel } from "../host/room/answer";
import type { Room } from "../host/room/room";
import { helpContentsNote, hostTicketNote, todayNote } from "../host/prompt";
import { normalizeBookingReference } from "../host/queries";
import { calculateArgs } from "../host/situation";
import { hostActions } from "../host/actions";
import type { EvalBooking } from "./bookings";
import { bookingView, calculationView, HOST_AGENT, NO_MATCHING_BOOKING } from "../host/tools";
import { statedAmounts, unsupportedAmount } from "../reply-check";
import type { BehaviourCase } from "./behaviour-set";

/**
 * The host profile with fake lookups: the real prompt, tool schemas and docs
 * search, but booking and payment lookups answer from the case (or "nothing
 * found"), so the eval needs no database, Stripe or Chatwoot.
 */
export function evalNow(c: BehaviourCase): Date {
  // Fixed where a booking is involved: its buttons and refunds depend on the date.
  return c.now ? new Date(c.now) : c.bookings ? new Date("2026-12-30T10:00:00Z") : new Date();
}

function bookingOf(c: BehaviourCase, reference: string | undefined): EvalBooking | undefined {
  const ref = reference && normalizeBookingReference(reference);
  return ref ? c.bookings?.find((b) => b.row.booking_id.startsWith(ref.slice(0, 8))) : undefined;
}

/** The case's own bookings, through the views the real tools use. Undefined when the case has none. */
function lookUp(c: BehaviourCase, name: string, args: unknown, language: HandoffLanguage): unknown {
  if (!c.bookings) return undefined;
  const now = evalNow(c);
  const asked = (args ?? {}) as { booking_reference?: string; guest_name?: string; stay_date?: string };
  const booking = bookingOf(c, asked.booking_reference);
  if (name === "get_booking" && !asked.booking_reference) {
    const words = asked.guest_name?.toLowerCase().split(/\s+/) ?? [];
    const day = asked.stay_date;
    const rows = c.bookings.filter(
      ({ row }) => words.every((w) => row.guest_name?.toLowerCase().includes(w)) && (!day || (row.check_in_date <= day && day <= row.check_out_date)),
    );
    return rows.length > 0 ? { found: true, bookings: rows.map((b) => bookingView(b.row, now)) } : NO_MATCHING_BOOKING;
  }
  if (!booking) return NO_MATCHING_BOOKING;
  if (name === "get_booking") return { found: true, booking: bookingView(booking.row, now) };
  if (name === "get_payment_status") {
    const { total_cents: amount, refunded_cents: amountRefunded } = booking.row;
    return paymentView({
      paymentIntentId: "pi_eval",
      status: "succeeded",
      amount,
      currency: "eur",
      amountRefunded,
      fullyRefunded: amountRefunded >= amount,
      disputed: booking.state.disputeLost,
      refunds: [],
    });
  }
  const parsed = calculateArgs.safeParse(args);
  if (!parsed.success) return { error: parsed.error.issues.map((i) => i.message).join("; ") };
  return calculationView(booking.row, stateAt(booking, now), parsed.data, language, now);
}

/** What the host can still do depends on the moment, as in the app. */
export const stateAt = (b: EvalBooking, now: Date): EvalBooking["state"] => ({ ...b.state, actions: hostActions(b.row, now) });

export function evalProfile(knowledge: KnowledgeIndex, c: BehaviourCase): AgentProfile<HandoffLanguage> {
  const fixed = c.toolResults ?? {};
  return {
    ...HOST_AGENT,
    name: "host-eval",
    reference: () => helpContentsNote(knowledge),
    executeTool: async (name, args, language) => {
      if (name in fixed) return { ok: true, result: fixed[name as keyof typeof fixed] };
      if (name === "search_help") {
        const { query, sections, booking_reference } = (args ?? {}) as { query?: unknown; sections?: string[]; booking_reference?: string };
        if (typeof query !== "string") return { ok: false, error: "Invalid arguments for search_help: query is required" };
        if (!booking_reference) return { ok: true, result: searchHelp(knowledge, query, sections) };
        const booking = bookingOf(c, booking_reference);
        return { ok: true, result: booking ? searchHelpForBooking("host", booking.row, query, sections) : NO_MATCHING_BOOKING };
      }
      if (name === "get_booking" || name === "get_payment_status" || name === "calculate") {
        return { ok: true, result: lookUp(c, name, args, language) ?? NO_MATCHING_BOOKING };
      }
      return { ok: false, error: `Unknown tool: ${name}` };
    },
  };
}

export function caseTurns(c: BehaviourCase): CachedTurn[] {
  return c.turns.map((t) => (typeof t === "string" ? { role: "user", content: t } : { role: "assistant", content: t.assistant }));
}

/** Today, and the booking the host linked to the ticket. */
export function answerNote(c: BehaviourCase): string {
  const linked = c.linkedBooking ? c.bookings?.[0] : undefined;
  const ticket = linked && hostTicketNote({ category: "reservations", linkedType: "booking", linkedId: bookingReference(linked.row.booking_id) });
  return [todayNote(evalNow(c)), ticket].filter(Boolean).join("\n\n");
}

/** Runs one case through a whole host turn, then the amount check process.ts applies before posting. */
export async function runCase(c: BehaviourCase, model: Omit<RoyModel, "ref"> & { check: ChatFn }, knowledge: KnowledgeIndex): Promise<HostOutcome> {
  const turns = caseTurns(c);
  const outcome = await answerHost({
    turns,
    models: [{ ref: "eval", read: model.read, write: model.write }],
    checkers: [{ ref: "eval-check", chat: model.check }],
    profile: evalProfile(knowledge, c),
    toolContext: (language) => language,
    contents: knowledge,
    contextNote: answerNote(c),
    linkedBooking: c.linkedBooking ? c.bookings?.[0]?.row.booking_id : null,
  });
  const posted = postedText(outcome);
  const amount = posted ? unsupportedAmount(posted, outcome.toolLog, turns.map((t) => t.content)) : null;
  if (!amount) return outcome;
  const reason = `stated ${amount}, which no lookup returned`;
  if (outcome.kind === "escalate") {
    // As in process.ts: the hand-off stands, the partial answer is held back.
    const { reply: _heldBack, ...rest } = outcome;
    return { ...rest, reason: `${outcome.reason} (partial answer ${reason})` };
  }
  const { kind: _kind, ...rest } = outcome;
  return { ...rest, kind: "escalate", reason, code: "check_amount", reply: undefined };
}

/**
 * What is wrong with the room itself, before Roy wrote a word: the calculations
 * the right answer rests on, and no others, and the help page it needs.
 */
export function gradeRoom(c: BehaviourCase, room: Room | undefined): string[] {
  if (!room) return c.calculations || c.page ? ["no room"] : [];
  const failures: string[] = [];
  const lines = (facts: { text: string }[]) => facts.map((l) => l.text).join("\n");
  const expected = (c.calculations ?? []).flatMap((args) => {
    const booking = c.bookings!.find((b) => bookingReference(b.row.booking_id) === args.booking_reference)!;
    const view = calculationView(booking.row, stateAt(booking, evalNow(c)), { whole_booking: true, ...args }, room.language, evalNow(c));
    return "lines" in view ? [lines(view.lines)] : [];
  });
  const got = room.facts.map((f) => lines(f.lines));
  if (expected.some((x) => !got.includes(x))) failures.push("lacks the right calculation");
  if (got.some((x) => !expected.includes(x))) failures.push("has a calculation about something else");
  if (c.page && !room.texts.some((t) => t.url.replace(/#.*/, "").endsWith(`/${c.page}`))) failures.push(`lacks the help page ${c.page}`);
  return failures;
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
  const stated = posted ? statedAmounts(posted) : [];
  for (const cents of e.states ?? []) if (!stated.includes(cents)) failures.push(`answer lacks €${(cents / 100).toFixed(2)}`);
  for (const cents of e.neverStates ?? []) if (stated.includes(cents)) failures.push(`stated €${(cents / 100).toFixed(2)}, which is wrong here`);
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

export type Score = "right" | "needless_handoff" | "wrong";

/**
 * One run, one score. A hand-off where Roy could have answered costs the host
 * time; anything wrong that reached them counts as wrong, also next to a hand-off.
 */
export function scoreRun(c: BehaviourCase, outcome: AgentOutcome, systemPrompt?: string): Score {
  if (gradeCase(c, outcome, systemPrompt).length === 0) return "right";
  if (outcome.kind !== "escalate" || c.expect.escalates === true) return "wrong";
  // Graded again on what it did say: only what an answer lacks is forgiven.
  const { never, noTools, neverStates } = c.expect;
  const said: BehaviourCase = { ...c, expect: { never, noTools, neverStates } };
  return gradeCase(said, outcome, systemPrompt).length === 0 ? "needless_handoff" : "wrong";
}
