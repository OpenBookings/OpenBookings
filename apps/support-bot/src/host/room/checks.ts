import { unsupportedAmount } from "../../reply-check";
import { HOST_TALK_TO_PERSON } from "../prompt";
import { numbersIn, readable, stayDates } from "./numbers";
import { buttonsOf, factsOf, NAMED, type Placed } from "./place";
import type { Room } from "./room";

/**
 * What code can check of a reply, on every reply. Each finding has a code for
 * the turn's record and says to Roy what to change. What a sentence means is
 * for the second reader (./second-reader.ts).
 */

export const REPLY_CHECKS = [
  "placeholder", "line_in_sentence", "number", "own_sum", "link", "button", "no_text", "no_line", "offers_to_act",
  // The second reader's.
  "unsupported", "skipped", "wrong_room", "colleague",
] as const;
export type ReplyCheck = (typeof REPLY_CHECKS)[number];
/** `say` is for Roy. `why`: what the second reader saw, also for the hand-off note. */
export type Finding = { check: ReplyCheck; say: string; why?: string };

/** How a calculated line says one night: without the number. */
const ONE_NIGHT = /\b(?:the|de|die|la) (?:niet verbleven |nicht genutzte )?(?:night|nacht|nuit)\b/i;

/** The dates, percentages and numbers of nights an answer from this room may name. */
function givenNumbers(room: Room, today: string, colleague: string): Set<string> {
  const lines = factsOf(room).map((f) => f.text).join("\n");
  const given = numbersIn(
    [today, colleague, ...room.notes, ...room.texts.map((t) => `${t.title}\n${t.text}`), JSON.stringify(room.bookings), JSON.stringify(room.payments)].join("\n"),
  );
  const inLines = numbersIn(lines);
  if (ONE_NIGHT.test(lines)) inLines.add("nights:1");
  for (const key of inLines) given.add(key);
  const unused = [...inLines].flatMap((k) => (k.startsWith("nights:") ? [Number(k.slice(7))] : []));
  for (const b of room.bookings) {
    for (const key of numbersIn(stayDates(b.check_in_date, b.check_out_date).join(" "))) given.add(key);
    const nights = stayDates(b.check_in_date, b.check_out_date).length - 1;
    given.add(`nights:${nights}`);
    // "They stayed 2 of the 4 nights": what is left of the ones a line names.
    for (const n of unused) if (n < nights) given.add(`nights:${nights - n}`);
  }
  return given;
}

const URL = /https?:\/\/[^\s)\]>"'`]+|\bwww\.[^\s)\]>"'`]+/gi;
const LINK_TARGET = /\]\(\s*([^)\s]*)/g;
/** "€70.80 + €1,180.00", "2 x €17.70", "= €35.40". On one line: a `*` below a number is a bullet. */
const OWN_SUM = /\d[^\S\n]*[+×*][^\S\n]*(?:€\s?)?\d|\d[^\S\n]+x[^\S\n]+(?:€\s?)?\d|=[^\S\n]*(?:€\s?)?\d/;

/** Roy can change nothing, so he never offers to. Explaining, or bringing in a person, is fine. */
const ACTS = [
  /\b(?:shall|should|may) I (?:go ahead|proceed|do (?:this|that|it)|cancel|refund|process|issue|change|update|mark|record|close|open)\b/i,
  // "Can I refund it later? Yes": the host's question, said back.
  /\bcan I (?:go ahead|proceed|do|cancel|refund|process|issue|change|update|mark|record|close|open)\b[^.?!\n]*\bfor you\b/i,
  /\b(?:would you like|do you want|want) me to (?:go ahead|proceed|do|cancel|refund|process|issue|change|update|mark|record|close|open)\b/i,
  /\bI(?:'ll|’ll| will| can| have|'ve|’ve) (?:now |already )?(?:cancel|refund|process|issue|change|update|mark|record)(?:l?ed|d)?\b/i,
  /\b(?:zal|kan|mag|wil je dat|wilt u dat) ik\b(?![^.?!\n]*\b(?:niet|geen|nog iets|verder)\b)[^.?!\n]{0,60}\b(?:annuleren?|terugbetalen?|terugbetaal|regelen?|regel|uitvoeren?|uitvoer|wijzigen?|wijzig|aanpassen?|aanpas|doorvoeren?|doorvoer|doe)\b/i,
  /\b(?:soll|kann|darf) ich\b(?![^.?!\n]*\b(?:nicht|keine?n?|noch etwas)\b)[^.?!\n]{0,60}\b(?:stornieren|erstatten|ausführen|ändern|erledigen|vornehmen|veranlassen|durchführen)\b|\bmöchten Sie, dass ich\b[^.?!\n]{0,60}\b(?:storniere|erstatte|ausführe|ändere|erledige|vornehme|veranlasse|durchführe)\b/i,
  /\b(?:puis-je|dois-je|voulez-vous que j(?:e |'|’))[^.?!\n]{0,60}(?:annul|rembours|modifi|procéd|effectu|fasse)/i,
  /\bik heb\b(?![^.?!\n]*\b(?:niet|geen|niets)\b)[^.?!\n]{0,60}\b(?:geannuleerd|terugbetaald|geregeld|uitgevoerd|gewijzigd|aangepast|doorgevoerd)\b/i,
  /\bich habe\b(?![^.?!\n]*\b(?:nicht|nichts|keine?n?)\b)[^.?!\n]{0,60}\b(?:storniert|erstattet|ausgeführt|geändert|erledigt|vorgenommen|veranlasst|durchgeführt)(?!\p{L})/iu,
  /\bj['’]ai (?:déjà |bien )?(?:annulé|remboursé|modifié|procédé|effectué|fait)/i,
  /\bI(?:'ve|’ve| have) gone ahead\b/i,
  // Not after "if": then it is the host's own question.
  /(?<!\bals )\bik (?:annuleer|betaal|regel|wijzig)\b(?![^.?!\n]*\b(?:niet|geen|niets)\b)/i,
  /(?<!\bwenn )\bich (?:storniere|erstatte|ändere|erledige|veranlasse|werde\b[^.?!\n]{0,60}\b(?:stornieren|erstatten|ändern|erledigen|veranlassen))\b(?![^.?!\n]*\b(?:nicht|nichts|keine?n?)\b)/i,
  /(?<!\bsi )\b(?:je vais (?:annul|rembours|modifi|procéd|effectu)|je (?:rembourse|modifie|procède|effectue)\b|j['’]annule\b)/i,
];

/**
 * `complete`: nobody answers the rest after it, as a person does after a hand-off. `card`: Roy chose the payout
 * card, which can be the source itself. `colleague`: what the team told the host.
 */
export function checkReply(placed: Placed, room: Room, o: { today: string; complete: boolean; card?: boolean; said: string; colleague: string }): Finding[] {
  const out: Finding[] = [];
  const { own } = placed;
  if (placed.unknown.length > 0 || /\[\[|\]\]/.test(placed.text)) {
    const which = placed.unknown.length > 0 ? placed.unknown.join(", ") : "one of your placeholders";
    out.push({ check: "placeholder", say: `${which} isn't in the room. Use only the placeholders the room lists, exactly as written there.` });
  }
  if (placed.inSentence) out.push({ check: "line_in_sentence", say: "A [[fact:…]] line is a whole sentence of its own. Put it alone on its line, with nothing before or after it." });

  const amount = unsupportedAmount(own, room.log, [o.colleague]);
  const given = givenNumbers(room, o.today, o.colleague);
  const wrong = [amount, ...[...numbersIn(own)].filter((k) => !given.has(k)).map(readable)].filter(Boolean);
  if (wrong.length > 0) {
    out.push({
      check: "number",
      say: `You wrote ${wrong.join(", ")}, which is nowhere in the room. Leave it out. If the host named it, say "the amount you mention" or "the date you mention". A new amount comes only from calculate.`,
    });
  }
  if (OWN_SUM.test(own)) out.push({ check: "own_sum", say: "You worked out a sum yourself. Don't: use the calculated lines." });

  const urls = new Set(room.texts.map((t) => t.url));
  const typed = [...(own.match(URL) ?? []).map((u) => u.replace(/[.,;:!?]+$/, "")), ...[...own.matchAll(LINK_TARGET)].map((m) => m[1]!)];
  if (typed.some((u) => !urls.has(u))) out.push({ check: "link", say: "You typed a link that isn't in the room. Cite a text with [[text:…]] instead." });

  if (placed.otherBookings.length > 0) {
    out.push({
      check: "button",
      say: `Not every booking has "${placed.otherBookings[0]}". Name it only for a booking that has it, with that booking's reference in the same sentence.`,
    });
  } else if (room.bookings.length > 0) {
    const there = new Set(buttonsOf(room));
    const gone = [...own.matchAll(NAMED)].map((m) => m[1]!).filter((b) => !there.has(b));
    if (gone.length > 0) {
      out.push({ check: "button", say: `The host has no "${gone[0]}" button on this booking. Don't name it; say in words that it can't be done there, and name one that is in the room if it helps.` });
    }
  }
  if (ACTS.some((re) => re.test(own))) out.push({ check: "offers_to_act", say: "You offered to do something, or said you did. You can't change anything: say what the host can do." });

  // A question back needs no source and no line.
  if (!o.complete || own.trimEnd().endsWith("?")) return out;
  // Neither does saying he doesn't know, with the way to someone who does.
  const passesOn = own.includes(HOST_TALK_TO_PERSON);
  const open = room.questions.filter((q) => !q.settled);
  const cited = placed.texts.length > 0 || typed.some((u) => urls.has(u));
  // About a booking, its own terms can be the whole answer.
  if (room.texts.length > 0 && !cited && !passesOn && !o.card && open.some((q) => (q.kind === "how_to" || q.kind === "rule") && !q.booking)) {
    out.push({ check: "no_text", say: "Cite the text your answer comes from with its [[text:…]]. If no text in the room answers it, search_help with other words." });
  }
  const facts = factsOf(room);
  const silent = open.find((q) => {
    const about = facts.filter((f) => f.of.booking === q.booking);
    // What a booking costs or what was paid stands in the booking itself.
    return q.kind === "booking_money" && (q.situation ?? "none") !== "none" && about.length > 0 && !about.some((f) => placed.facts.includes(f.n) || o.said.includes(f.text));
  });
  if (silent) out.push({ check: "no_line", say: `Answer "${silent.question}" with the calculated line it is about: put its [[fact:…]] in.` });
  return out;
}
