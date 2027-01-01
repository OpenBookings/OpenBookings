import type { Nodes, PhrasingContent, Root } from "mdast";
import type {} from "mdast-util-mdx";
import remarkGfm from "remark-gfm";
import remarkMdx from "remark-mdx";
import remarkParse from "remark-parse";
import { unified } from "unified";

/** The text holds something a legal page can't show. */
export class LegalMarkdownError extends Error {
  constructor(
    message: string,
    readonly line: number | null,
  ) {
    super(line === null ? message : `Line ${line}: ${message}`);
    this.name = "LegalMarkdownError";
  }
}

/** The tags a text can use and their attributes, always plain text. True: required. */
const TAGS = new Map<string | null, Record<string, boolean>>([
  ["Section", { id: true, number: false, title: true }],
  ["Lead", {}],
  ["Panel", {}],
  ["Note", {}],
  ["Callout", { title: true }],
  ["CardGroup", {}],
  ["DataCard", { title: true }],
  ["Meta", { why: false, basis: false }],
  ["ChoiceList", {}],
  ["Choice", { label: true }],
  ["DashList", {}],
]);

/** The Markdown a text can use. Everything else is refused, so nothing new gets through by itself. */
const MARKDOWN = new Set(["root", "paragraph", "text", "strong", "emphasis", "inlineCode", "link", "heading", "list", "listItem", "table", "tableRow", "tableCell"]);

/** Sites, mail, a section, or a page of our own; "//site" and "/\site" are other sites. */
const LINK = /^(https?:|mailto:|#|\/(?![/\\]))/i;

/** Why this node can't be in a legal text, or null. */
function problem(node: Nodes, parent: Nodes | null, ids: Set<string>): string | null {
  if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") {
    const allowed = TAGS.get(node.name);
    if (!allowed) return `<${node.name ?? ""}> is not a tag of the legal texts`;
    const values = new Map<string, string>();
    for (const attribute of node.attributes) {
      if (attribute.type !== "mdxJsxAttribute" || typeof attribute.value !== "string") return `an attribute of <${node.name}> is not plain text`;
      if (!Object.hasOwn(allowed, attribute.name)) return `<${node.name}> has no "${attribute.name}"`;
      values.set(attribute.name, attribute.value);
    }
    const missing = Object.keys(allowed).find((name) => allowed[name] && !values.get(name)?.trim());
    if (missing) return `<${node.name}> needs a "${missing}"`;
    // The page would leave these out without a word.
    if (node.name === "DashList" && (node.children.length !== 1 || node.children[0]!.type !== "list")) return "a DashList holds one list and nothing else";
    if (node.name === "Meta" && node.children.length > 0) return "<Meta> holds no text of its own";
    if (node.name === "Section") {
      if (parent?.type !== "root") return "a Section can't be inside something else";
      const id = values.get("id")!;
      if (ids.has(id)) return `two sections are called "${id}"`;
      ids.add(id);
    }
    return null;
  }
  if (!MARKDOWN.has(node.type)) return `${node.type} is not part of the legal texts`;
  if (node.type === "heading" && node.depth !== 3) return "a heading inside a section starts with ###";
  if (node.type === "list" && node.ordered) return "numbered lists are not part of the legal texts";
  if (node.type === "listItem" && typeof node.checked === "boolean") return "checkboxes are not part of the legal texts";
  if (node.type === "link" && !LINK.test(node.url)) return `the link "${node.url}" is not allowed`;
  return null;
}

/** <Note>text</Note> on its own is a block, not a paragraph that holds one. MDX does the same. */
function unwrapTags(children: Nodes[]): Nodes[] {
  return children.flatMap((child) => {
    if (child.type !== "paragraph") return [child];
    const tags = child.children.filter((c) => c.type === "mdxJsxTextElement");
    const onlyTags = child.children.every((c) => c.type === "mdxJsxTextElement" || (c.type === "text" && !c.value.trim()));
    if (tags.length === 0 || !onlyTags) return [child];
    return tags.map((tag) => ({ ...tag, type: "mdxJsxFlowElement" }) as unknown as Nodes);
  });
}

function check(node: Nodes, parent: Nodes | null, ids: Set<string>): void {
  const found = problem(node, parent, ids);
  if (found) throw new LegalMarkdownError(found, node.position?.start.line ?? null);
  if (!("children" in node)) return;
  node.children = unwrapTags(node.children) as typeof node.children;
  for (const child of node.children) check(child, node, ids);
}

/** Reads a legal text. Never runs anything in it: what isn't plain Markdown or a known tag throws. */
export function parseLegalMarkdown(markdown: string): Root {
  let root: Root;
  try {
    root = unified().use(remarkParse).use(remarkGfm).use(remarkMdx).parse(markdown);
  } catch (error) {
    // remark-mdx: a tag that isn't closed, or code that isn't even valid.
    const { reason, line } = error as { reason?: string; line?: number };
    throw new LegalMarkdownError(reason ?? String(error), line ?? null);
  }
  check(root, null, new Set());
  return root;
}

const PHRASING = new Set<string>(["text", "strong", "emphasis", "inlineCode", "link"] satisfies PhrasingContent["type"][]);
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

/** Without the attributes of the node itself: `lines` has those. A link says where it goes, unless that is its text. */
function plainText(node: Nodes): string {
  if ("value" in node) return node.value;
  if (!("children" in node)) return "";
  const text = node.children.map((child) => [...Object.values(attributes(child)), plainText(child)].join(" ")).join("");
  return node.type === "link" && node.url.replace(/^mailto:/, "") !== text ? `${text} (${node.url})` : text;
}

function attributes(node: Nodes): Record<string, string> {
  return "attributes" in node ? Object.fromEntries(node.attributes.map((a) => ["name" in a ? a.name : "", String(a.value)])) : {};
}

function lines(node: Nodes): string[] {
  const own = Object.values(attributes(node)).map(tidy);
  if (node.type === "tableRow") return [node.children.map((cell) => tidy(plainText(cell))).join(" | ")];
  if (!("children" in node)) return own;
  if (node.children.some((child) => PHRASING.has(child.type))) return [...own, tidy(plainText(node))];
  return [...own, ...node.children.flatMap(lines)];
}

export type LegalSection = { id: string; number: string | null; title: string; blocks: string[] };

/** The text per section, one plain line per paragraph, list item and table row. What stands outside a section is "intro". */
export function legalSections(root: Root): LegalSection[] {
  const intro: LegalSection = { id: "intro", number: null, title: "", blocks: [] };
  const sections: LegalSection[] = [];
  for (const node of root.children) {
    if (node.type === "mdxJsxFlowElement" && node.name === "Section") {
      const { id, number, title } = attributes(node);
      sections.push({ id: id!, number: number ?? null, title: title!, blocks: node.children.flatMap(lines) });
    } else {
      intro.blocks.push(...lines(node));
    }
  }
  return intro.blocks.length > 0 ? [intro, ...sections] : sections;
}
