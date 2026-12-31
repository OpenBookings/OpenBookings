import type { Room, RoomFacts, RoomText } from "./room";
import { fixedLines } from "./fixed-lines";

/**
 * Facts, buttons and links reach the host only as code wrote them. Roy writes
 * a placeholder where one belongs; this puts the real thing there, and adds
 * the lines of a calculation he left out.
 */

export type PlacedFact = { n: number; text: string; of: RoomFacts };

/** Every line in the room by its number, naming the booking when there is more than one. */
export function factsOf(room: Room): PlacedFact[] {
  const several = new Set([...room.facts.map((f) => f.booking), ...room.bookings.map((b) => b.booking_reference)]).size > 1;
  let n = 0;
  return room.facts.flatMap((of) => of.lines.map((l) => ({ n: ++n, text: several ? `${of.booking}: ${l.text}` : l.text, of })));
}

export const factTag = (n: number) => `[[fact:${n}]]`;
export const textTag = (n: number) => `[[text:${n}]]`;
export const buttonTag = (name: string) => `[[button:${name}]]`;

export const buttonsOf = (room: Room) => [...new Set(room.bookings.flatMap((b) => b.buttons_for_host.map((x) => x.button)))];

const link = (t: RoomText) => `[${t.title.replace(/[[\]]/g, "")}](${t.url})`;

const FACT = /\[\[\s*fact\s*:\s*(\d+)\s*\]\]/gi;
const BUTTON = /(?:\*\*|["“„«»”'])?\[\[\s*button\s*:\s*([^\]]+?)\s*\]\](?:\*\*|["”“«»'])?/gi;
const TEXT = /\[\[\s*text\s*:\s*(\d+)\s*\]\]/gi;
/** What may stand next to a line on its own: a bullet before it, a full stop after it. */
const NOTHING_ELSE = /^[\s\-*•.:;,]*$/;

export type Placed = {
  /** The reply as the host reads it. */
  text: string;
  /** Only what Roy wrote himself: what the number checks read. */
  own: string;
  facts: number[];
  texts: number[];
  /** Placeholders that point to nothing in the room. */
  unknown: string[];
  /** A line was put in the middle of a sentence. */
  inSentence: boolean;
};

/**
 * The lines that have to be in the answer: all of a calculation belong
 * together, since "room price: you don't have to refund it" alone sounds as if
 * nothing is owed. What Roy looked up himself counts once he uses a line of it.
 */
export function requiredFacts(room: Room, placed: number[], said: string): PlacedFact[] {
  const all = factsOf(room);
  const used = new Set(all.filter((f) => placed.includes(f.n)).map((f) => f.of));
  return all.filter((f) => f.of.situation !== "none" && (!f.of.byRoy || used.has(f.of)) && !said.includes(f.text));
}

/** `said`: what the host already got in this ticket; a line in it needn't come again. */
export function place(draft: string, room: Room, said: string): Placed {
  const facts = new Map(factsOf(room).map((f) => [f.n, f]));
  const buttons = new Map(buttonsOf(room).map((b) => [b.toLowerCase(), b]));
  const placed: number[] = [];
  const texts: number[] = [];
  const unknown: string[] = [];
  let inSentence = false;
  let hasButton = false;

  type Block = { fact: number } | { line: string };
  const blocks: Block[] = [];
  for (const line of draft.trim().split("\n")) {
    const here = [...line.matchAll(FACT)].map((m) => Number(m[1]));
    if (here.length === 0) {
      blocks.push({ line });
      continue;
    }
    const rest = line.replace(FACT, "");
    if (!NOTHING_ELSE.test(rest)) {
      inSentence = true;
      blocks.push({ line: rest });
    }
    for (const n of here) {
      if (!facts.has(n)) unknown.push(factTag(n));
      else if (!placed.includes(n)) {
        placed.push(n);
        blocks.push({ fact: n });
      }
    }
  }

  const own = blocks
    .flatMap((b) => ("line" in b ? [b.line.replace(BUTTON, "").replace(TEXT, "")] : []))
    .join("\n");

  // What he left out goes below the lines of the same calculation, or at the end.
  for (const missing of requiredFacts(room, placed, said).filter((f) => !placed.includes(f.n))) {
    const last = blocks.findLastIndex((b) => "fact" in b && facts.get(b.fact)!.of === missing.of);
    blocks.splice(last === -1 ? blocks.length : last + 1, 0, { fact: missing.n });
    placed.push(missing.n);
  }

  let text = "";
  // Lines next to each other are one list, whatever empty lines he put between them.
  const isBlank = (b: Block | undefined) => b !== undefined && "line" in b && b.line.trim() === "";
  const shown = blocks.filter((b, i) => !(isBlank(b) && ["fact" in (blocks[i - 1] ?? {}), "fact" in (blocks[i + 1] ?? {})].includes(true)));
  for (const [i, b] of shown.entries()) {
    const isFact = "fact" in b;
    const afterFact = i > 0 && "fact" in shown[i - 1]!;
    if (i > 0) text += isFact !== afterFact ? "\n\n" : "\n";
    text += isFact ? `- ${facts.get(b.fact)!.text}` : b.line;
  }
  text = text
    .replace(BUTTON, (whole, name: string) => {
      const button = buttons.get(name.toLowerCase());
      if (!button) unknown.push(buttonTag(name));
      else hasButton = true;
      return button ? `**${button}**` : whole;
    })
    .replace(TEXT, (whole, n: string) => {
      const t = room.texts[Number(n) - 1];
      if (!t) unknown.push(textTag(Number(n)));
      else texts.push(Number(n));
      return t ? link(t) : whole;
    });
  const role = fixedLines(room.language).buttonRole;
  if (hasButton && !said.includes(role)) text += `\n\n${role}`;
  return { text: text.replace(/\n{3,}/g, "\n\n").trim(), own, facts: placed, texts, unknown, inSentence };
}
