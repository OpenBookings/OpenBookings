import { diffArrays } from "diff";
import { type LegalSection, legalSections, parseLegalMarkdown } from "./markdown";

export type Piece = { kind: "same" | "added" | "removed"; text: string };
export type SectionChange = {
  id: string;
  number: string | null;
  title: string;
  /** The old title, when it changed. */
  titleFrom: string | null;
  change: "same" | "changed" | "added" | "removed";
  /** The old number, "–" when it had none. Null: not renumbered. */
  renumberedFrom: string | null;
  /** The text, with an empty line between paragraphs, list items and table rows. */
  pieces: Piece[];
};

/** Words with the space after them; a number such as 4.5 or 1,000 is one word, and so is each line break. */
const WORDS = /(?:\d+(?:[.,]\d+)*|[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*|[^\s])[^\S\n]*|\s/gu;

function comparePieces(from: string, to: string): Piece[] {
  return diffArrays(from.match(WORDS) ?? [], to.match(WORDS) ?? []).map(({ added, removed, value }) => ({
    kind: added ? "added" : removed ? "removed" : "same",
    text: value.join(""),
  }));
}

const textOf = (section: LegalSection) => section.blocks.join("\n\n");

function compareSection(from: LegalSection, to: LegalSection): SectionChange {
  const pieces = comparePieces(textOf(from), textOf(to));
  const titleFrom = from.title === to.title ? null : from.title;
  return {
    id: to.id,
    number: to.number,
    title: to.title,
    titleFrom,
    change: titleFrom === null && pieces.every((p) => p.kind === "same") ? "same" : "changed",
    renumberedFrom: from.number !== to.number ? (from.number ?? "–") : null,
    pieces,
  };
}

const whole = (section: LegalSection, kind: "added" | "removed"): SectionChange => ({
  id: section.id,
  number: section.number,
  title: section.title,
  titleFrom: null,
  change: kind,
  renumberedFrom: null,
  pieces: [{ kind, text: textOf(section) }],
});

/** What changed between two texts, per section, in the order of `to`. A removed section stays after the one it followed. */
export function compareTexts(from: string, to: string): SectionChange[] {
  const before = legalSections(parseLegalMarkdown(from));
  const after = legalSections(parseLegalMarkdown(to));
  const changes = after.map((section) => {
    const old = before.find((s) => s.id === section.id);
    return old ? compareSection(old, section) : whole(section, "added");
  });
  before.forEach((section, i) => {
    if (after.some((s) => s.id === section.id)) return;
    const previous = changes.findIndex((c) => c.id === before[i - 1]?.id);
    changes.splice(previous + 1, 0, whole(section, "removed"));
  });
  return changes;
}

const VERSION = "[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*";
const RANGE = new RegExp(`^(${VERSION})\\.{3}(${VERSION})$`);

/** A name a version can have. Anything else in an address never reaches the database. */
export const isVersionName = (name: string) => new RegExp(`^${VERSION}$`).test(name);

/** "1.11...1.12" as its two versions, or null. */
export function parseRange(range: string): [from: string, to: string] | null {
  const match = range.match(RANGE);
  return match ? [match[1]!, match[2]!] : null;
}
