import type { Nodes } from "mdast";
import { documentFacts, factChangeProblems, factNumber, factProblems, factUnit, inShortProblems, LEGAL_FACTS, type FactKey } from "../facts";
import { LegalMarkdownError, legalSections, parseLegalMarkdown } from "../markdown";
import { LEGAL_DOCUMENT_LABELS, type LegalFacts, type LegalLocale } from "../types";
import { LEGAL_LOCALE_LABELS } from "../ui/strings";
import type { Draft } from "./drafts";

// Also runs in the browser, while someone types (../editor.ts).

export const URGENT_GROUNDS = { legal_duty: "A legal duty that leaves no time", sudden_danger: "A sudden danger, such as fraud or a data breach" } as const;

/** Days between announcing a material change and the day it takes effect, both as Amsterdam dates. Gives 30 full days. */
export const MATERIAL_NOTICE_DAYS = 31;

/** A draft as it is stored: no spaces around the title and summary, no empty "in short" lines. */
export const tidyDraft = (draft: Draft): Draft => ({
  ...draft,
  summary: draft.summary?.trim() || null,
  texts: draft.texts.map((t) => ({ ...t, title: t.title.trim(), markdown: t.markdown.replace(/\r\n?/g, "\n"), inShort: t.inShort.map((line) => line.trim()).filter(Boolean) })),
});

const PLACEHOLDER = /\{\{([^{}\n]*)\}\}/g;

/** "Commission percent" as "[COMMISSION PERCENT]", which the checks see as not filled in. */
const open = (key: FactKey) => `[${LEGAL_FACTS[key].label.replaceAll("-", " ").toUpperCase()}]`;

/** The text with {{facts.commissionPercent}} as the number itself. Throws on a name that is no number of ours. */
export function fillFacts(markdown: string, facts: LegalFacts, locale: LegalLocale): string {
  return markdown.replace(PLACEHOLDER, (placeholder, name: string, offset: number) => {
    const key = name.replace(/^facts\./, "") as FactKey;
    if (!name.startsWith("facts.") || !Object.hasOwn(LEGAL_FACTS, key) || !factUnit(key)) {
      throw new LegalMarkdownError(`${placeholder} is not a fact`, markdown.slice(0, offset).split("\n").length);
    }
    const value = facts[key];
    return typeof value === "number" ? factNumber(value, locale) : open(key);
  });
}

function* walk(node: Nodes): Generator<Nodes> {
  yield node;
  if ("children" in node) for (const child of node.children) yield* walk(child);
}

/** [KVK], [to be confirmed], {{facts.x}}. Our texts use two pairs of brackets themselves: "[removed]" and "[ Reserved — … ]". */
const notFilledIn = (text: string): string[] =>
  [...new Set(text.match(/\[[^[\]\n]*\]|\{\{[^{}\n]*\}\}/g) ?? [])].filter((found) => !/^\[(removed|\s*Reserved\b.*)\]$/.test(found)).map((found) => `${found} is not filled in`);

/** Plain words a reader gets: the summary, the explanation. */
export const plainProblems = notFilledIn;

/** What the standard fonts of a PDF have (../pdf.ts). */
const PRINTABLE = new Set(new TextDecoder("windows-1252").decode(Uint8Array.from({ length: 256 }, (_, i) => i)));

/** What keeps a filled-in text from being published. A text that can't be read gives that one problem. */
export function textProblems(markdown: string): string[] {
  let root;
  try {
    root = parseLegalMarkdown(markdown);
  } catch (error) {
    if (error instanceof LegalMarkdownError) return [error.message];
    throw error;
  }
  const nodes = [...walk(root)];
  const ids = sectionIds(root);
  const links = nodes.flatMap((n) => (n.type === "link" && n.url.startsWith("#") && !ids.includes(n.url.slice(1)) ? [n.url] : []));
  const attributes = nodes.flatMap((n) => ("attributes" in n ? n.attributes.map((a) => String(a.value)) : []));
  const words = legalSections(root).flatMap((s) => [s.title, ...s.blocks]);
  return [
    ...(ids.length === 0 ? ["the text has no sections"] : []),
    ...[...new Set(links)].map((url) => `a link goes to "${url}", which is not a section`),
    ...notFilledIn([...words, ...attributes].join("\n")),
  ];
}

export const sectionIds = (root: ReturnType<typeof parseLegalMarkdown>): string[] =>
  root.children.flatMap((n) => (n.type === "mdxJsxFlowElement" && n.name === "Section" ? [String(n.attributes.find((a) => "name" in a && a.name === "id")!.value)] : []));

/** The version a draft replaces. */
export type Before = { facts: LegalFacts; texts: Partial<Record<LegalLocale, string>> };

/** What is missing or wrong in a draft: shown while someone types, and checked again before announcing. */
export function draftProblems(draft: Draft, before: Before | null): string[] {
  const name = LEGAL_DOCUMENT_LABELS[draft.document];
  const missing = documentFacts(draft.document).filter((key) => draft.facts[key] === undefined);
  const sections = new Map<LegalLocale, string>();
  const perText = draft.texts.flatMap(({ locale, title, markdown, inShort, isAuthoritative }) => {
    const found = [...notFilledIn([title, ...inShort].join("\n")), ...inShortProblems(inShort, draft.facts, locale)];
    try {
      const text = fillFacts(markdown, draft.facts, locale);
      const missing = isAuthoritative ? [...new Set(title + text)].filter((character) => !PRINTABLE.has(character)) : [];
      if (missing.length > 0) found.push(`the PDF in the email can't show ${missing.join(", ")}`);
      const root = parseLegalMarkdown(text);
      found.push(...textProblems(text));
      sections.set(locale, sectionIds(root).join());
      if (sections.has("en") && sections.get("en") !== sections.get(locale)) found.push("the sections are not the same as in English");
      found.push(...factProblems(draft.document, text, draft.facts, locale));
      const old = before?.texts[locale];
      if (before && old !== undefined) found.push(...factChangeProblems({ text, raw: markdown, facts: draft.facts }, { text: old, facts: before.facts }, locale));
    } catch (error) {
      if (!(error instanceof LegalMarkdownError)) throw error;
      found.push(error.message);
    }
    return found.map((problem) => `${name}, ${LEGAL_LOCALE_LABELS[locale]}: ${problem}`);
  });
  return [
    ...(draft.summary?.trim() ? [] : [`${name}: the summary is empty`]),
    ...notFilledIn(draft.summary ?? "").map((problem) => `${name}, summary: ${problem}`),
    ...missing.map((key) => `${name}: ${LEGAL_FACTS[key].label} is not filled in`),
    ...perText,
  ];
}
