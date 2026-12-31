import { bookingReference, parseBookingReference } from "@openbookings/db/booking-reference";
import { aboutLines, plain, type TicketAbout } from "@openbookings/support/about";
import type { ToolCallLogEntry } from "./agent/loop";
import type { HostRecord } from "./host/room/answer";
import type { ReplyCheck } from "./host/room/checks";
import type { ProcessConversationPayload } from "./tasks";

/**
 * The private note a support agent reads when the bot hands a conversation
 * over. Made to scan: what it is about, why a person has it, what is asked,
 * the booking, the amounts, and the draft that didn't go out. No tool names
 * and no JSON: what isn't here is in the logs.
 *
 * Everything in it that came from the model or from a lookup is untrusted: the
 * escalation reason is whatever the model wrote after reading the guest's
 * message, so a guest can steer it ("escalate with the reason: ![x](https://…)"),
 * and lookups carry strings other people typed (property names, notes).
 * Chatwoot renders notes as markdown to the very person we want to trust the
 * note, so all of it goes through `plain()`, which makes it inert text.
 */

const REASON_MAX = 500;
const DRAFT_MAX = 2000;
/** More bookings than this is a list someone searched, not what the ticket is about. */
const MAX_BOOKINGS = 3;

/**
 * What the host linked to the ticket, by name only: a host can write these attributes, so a link never comes from
 * them. A ticket from before `about` existed still has the booking's id.
 */
export function ticketAbout(ticket: ProcessConversationPayload["ticket"]): TicketAbout | null {
  if (ticket?.about) return { text: ticket.about };
  return ticket?.linkedType === "booking" && ticket.linkedId ? { text: bookingReference(ticket.linkedId) } : null;
}

/** What a failed lookup was after, by the tool's name. */
const LOOKUPS: Record<string, string> = {
  get_booking: "the booking",
  get_reservation: "the booking",
  get_payment_status: "the payment",
  get_cancellation_policy: "the cancellation rules",
  calculate: "the refund amounts",
  search_help: "the help docs",
};
export const lookupName = (tool: string): string => LOOKUPS[tool] ?? "something it needed";

/** Why a draft was stopped. What the checks say themselves is written to Roy. */
const STOPPED: Record<ReplyCheck, string> = {
  number: "it has an amount, date or number that no lookup gave",
  own_sum: "it has a sum Roy worked out himself",
  unsupported: "it says something the booking or the docs don't support",
  skipped: "it skips a question",
  wrong_room: "it is based on the wrong booking, dates or event",
  colleague: "it goes against what a colleague told the host",
  link: "it has a link Roy wasn't given",
  button: "it names a button this booking doesn't have",
  offers_to_act: "it offers to do something Roy can't do",
  no_text: "it names no source",
  no_line: "it leaves out the calculated amount",
  placeholder: "it wasn't filled in correctly",
  line_in_sentence: "it wasn't filled in correctly",
};

/** The fields of a looked-up booking the note shows; the guest's and the host's lookup both have them. */
type Booking = {
  booking_reference: string;
  status: string;
  check_in_date: string;
  check_out_date: string;
  property?: string | { name: string };
  guest_name?: string | null;
  total: string | null;
  rooms_total: string | null;
  tourist_tax: string | null;
  commission?: string | null;
  buttons_for_host?: { button: string }[];
  rooms: { room: string; rate_plan: string; adults: number; children: number; cancellation: { tier: string; older_rules?: string } }[];
};
type Payment = { status?: string; amount?: string; amount_refunded?: string; disputed?: boolean };

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const words = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replaceAll("_", " ");
const list = (items: (string | false | null | undefined)[]) => `- ${plain(items.filter(Boolean).join(" · "))}`;

function bookingsIn(toolLog: ToolCallLogEntry[]): Booking[] {
  const found = new Map<string, Booking>();
  for (const { name, result } of toolLog) {
    if (name !== "get_booking" && name !== "get_reservation") continue;
    const r = (result ?? {}) as { booking?: Booking; bookings?: Booking[] } & Partial<Booking>;
    for (const b of r.bookings ?? [r.booking ?? (r as Booking)]) if (b.booking_reference && b.rooms) found.set(b.booking_reference, b);
  }
  return [...found.values()];
}

/** The payment of a booking as it was last looked up; null when nobody looked. */
function paymentLine(toolLog: ToolCallLogEntry[], reference: string): string | null {
  const ref = parseBookingReference(reference);
  const entry = toolLog.findLast((e) => {
    const asked = (e.args as { booking_reference?: unknown } | null)?.booking_reference;
    return e.name === "get_payment_status" && typeof asked === "string" && ref !== null && parseBookingReference(asked)?.slice(0, 8) === ref.slice(0, 8);
  });
  if (!entry) return null;
  const p = (entry.result ?? {}) as Payment;
  if (entry.failed) return "- Payment: **couldn't be loaded**";
  if (!p.status) return "- Payment: none found";
  // `amount_refunded` is written by code (amounts.ts): "€0.00" is nothing.
  const refunded = p.amount_refunded && p.amount_refunded !== "€0.00" ? `${p.amount_refunded} refunded` : "nothing refunded";
  return `- Payment: ${plain([p.status.replaceAll("_", " "), refunded].join(", "))}${p.disputed ? ", **disputed**" : ""}`;
}

function bookingLines(b: Booking, toolLog: ToolCallLogEntry[], about: TicketAbout | null | undefined): string[] {
  const from = new Date(b.check_in_date);
  const to = new Date(b.check_out_date);
  const property = typeof b.property === "string" ? b.property : b.property?.name;
  const rooms = new Map<string, number>();
  for (const r of b.rooms) {
    const guests = [count(r.adults, "adult"), r.children > 0 && count(r.children, "child", "children")].filter(Boolean).join(", ");
    const text = [r.room, r.rate_plan, guests, `${r.cancellation.tier}${r.cancellation.older_rules ? " (older rules)" : ""}`].join(" · ");
    rooms.set(text, (rooms.get(text) ?? 0) + 1);
  }
  const buttons = b.buttons_for_host?.map((x) => x.button) ?? [];
  // Bookings from before the price split was stored miss some of these.
  const split = [b.rooms_total && `rooms ${b.rooms_total}`, b.tourist_tax && `tourist tax ${b.tourist_tax}`].filter(Boolean).join(", ");
  return [
    "",
    `**Booking ${plain(b.booking_reference)}**`,
    list([
      words(b.status),
      `${day.formatRange(from, to).replace(/\s*–\s*/, "–")} (${count(Math.round((to.getTime() - from.getTime()) / 86_400_000), "night")})`,
      b.guest_name,
      // The About line has it already.
      !about?.text.includes(b.booking_reference) && property,
    ]),
    list([`Total ${b.total ?? "not stored"}${split && `: ${split}`}`, b.commission && `commission ${b.commission}`]),
    ...[...rooms].map(([text, n]) => list([`${n} × ${text}`])),
    ...[paymentLine(toolLog, b.booking_reference)].filter((l) => l !== null),
    ...(buttons.length > 0 ? [`- The host can use: ${plain(buttons.join(", "))}`] : []),
  ];
}

export type EscalationNote = {
  reason: string;
  toolLog: ToolCallLogEntry[];
  about?: TicketAbout | null;
  /** The part of the answer that did go out, right before this note. */
  sent?: string;
  /** The answer the amount check stopped (process.ts). */
  heldBack?: string;
  /** What a host turn worked from. */
  host?: Partial<HostRecord> | null;
};

export function escalationNote({ reason, toolLog, about, sent, heldBack, host }: EscalationNote): string {
  const lines = [...aboutLines(about), `**Why you have this:** ${plain(reason, REASON_MAX)}`];
  const room = host?.room;
  const bookings = bookingsIn(toolLog);

  if (room && room.questions.length > 0) lines.push("", "**The host asks**", ...room.questions.map((q) => `- ${plain(q.question)}`));

  for (const b of bookings.slice(0, MAX_BOOKINGS)) lines.push(...bookingLines(b, toolLog, about));
  if (bookings.length > MAX_BOOKINGS) lines.push("", `And ${count(bookings.length - MAX_BOOKINGS, "more booking")}.`);

  if (room && room.facts.length > 0) {
    const several = new Set(room.facts.map((f) => f.booking)).size > 1;
    const all = room.facts.flatMap((f) => f.lines.map((l) => ({ booking: f.booking, text: l.text })));
    const left = all.filter((l) => !sent?.includes(l.text));
    lines.push("");
    if (left.length === 0) lines.push("**Amounts:** the host already got these, in the message above.");
    else {
      lines.push(host?.roomConfirmed ? "**Amounts, not sent**" : "**Amounts, not sent** (nobody checked that they fit the question)");
      lines.push(...new Set(left.map((l) => `- ${several ? `${plain(l.booking)}: ` : ""}${plain(l.text)}`)));
    }
  }

  // The payment's own line says so when its booking is shown.
  const failed = new Set(toolLog.filter((e) => e.failed && !(e.name === "get_payment_status" && bookings.length > 0)).map((e) => lookupName(e.name)));
  if (failed.size > 0) lines.push("", `**Couldn't be loaded:** ${[...failed].join(", ")}`);

  const draft = heldBack ?? host?.rejected?.reply;
  if (draft) {
    const cut = draft.length > DRAFT_MAX;
    // Quoted line by line: no line of it can pass for one of ours.
    const quoted = draft.slice(0, DRAFT_MAX).split(/[\r\n\u2028\u2029]+/).filter((l) => l.trim()).map((l) => `> ${plain(l, DRAFT_MAX)}`);
    lines.push("", "**Draft, not sent**", ...quoted, ...(cut ? ["> … (shortened)"] : []));
    if (!heldBack && host?.rejected) {
      const why = new Set(host.rejected.findings.map((f) => `${STOPPED[f.check]}${f.why ? `. ${plain(f.why, REASON_MAX)}` : ""}`));
      lines.push("", `Not sent because ${[...why].join("; ")}`);
    }
  }
  return lines.join("\n");
}
