import type { Nodes } from "mdast";
import { factNumber, factUnit, LEGAL_FACTS, type FactKey } from "../facts";
import { LegalMarkdownError, parseLegalMarkdown } from "../markdown";
import type { LegalFacts, LegalLocale } from "../types";

// Also runs in the browser, while someone types (../editor.ts).

const PLACEHOLDER = /\{\{(.*?)\}\}/g;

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
  const values = nodes.flatMap((n) => [...("value" in n ? [n.value] : []), ...("attributes" in n ? n.attributes.map((a) => String(a.value)) : [])]);
  // [KVK], [HOSTING]: nobody filled it in. A link's own text is a node without its brackets.
  const open = values.flatMap((value) => value.match(/\[[A-Z][A-Z0-9 _/-]*\]/g) ?? []);
  return [
    ...(ids.length === 0 ? ["the text has no sections"] : []),
    ...[...new Set(links)].map((url) => `a link goes to "${url}", which is not a section`),
    ...[...new Set(open)].map((text) => `${text} is not filled in`),
  ];
}

export const sectionIds = (root: ReturnType<typeof parseLegalMarkdown>): string[] =>
  root.children.flatMap((n) => (n.type === "mdxJsxFlowElement" && n.name === "Section" ? [String(n.attributes.find((a) => "name" in a && a.name === "id")!.value)] : []));
