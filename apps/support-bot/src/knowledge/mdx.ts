/**
 * MDX → plain sections the search can index and the model can read. Our MDX
 * comes in two shapes:
 *
 *  - help docs and the Host Agreement: markdown headings (`##`, `###`);
 *  - the guest legal texts: `<Section id="…" number="…" title="…">` blocks.
 *
 * Both are flattened to `{ heading, anchor, text }`. JSX tags are dropped and
 * their children kept (a `<Callout>` warning is often the most useful line on
 * a page); links keep their words, not their targets.
 */

export type MdxSection = {
  /** The heading as a reader sees it, e.g. "3.2 Host Acceptance". */
  heading: string;
  /** In-page anchor, when the page has a stable one. */
  anchor: string | null;
  text: string;
};

export type MdxPage = { title: string; sections: MdxSection[] };

/** Same rule as github-slugger, which the docs site uses for heading ids. */
export function slugify(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/** JSX tags (opening, closing, self-closing); children stay. */
const JSX_TAG = /<\/?[A-Za-z][\w.]*(?:\s[^<>]*)?\/?>/g;

/**
 * Strip tags until none are left: one pass can join the halves of a nested
 * fragment into a new tag ("<scr<x>ipt>" → "<script>").
 */
function stripTags(text: string): string {
  let previous: string;
  let current = text;
  do {
    previous = current;
    current = current.replace(JSX_TAG, "");
  } while (current !== previous);
  return current;
}

/** Markdown and JSX down to readable text. */
export function plainText(mdx: string): string {
  return (
    stripTags(
      // Fenced code is never support material.
      mdx.replace(/```[\s\S]*?```/g, ""),
    )
      // Images, then links: keep the words.
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      // Emphasis and inline code markers.
      .replace(/(\*\*|__|\*|`)/g, "")
      // Horizontal rules and table separator rows, one line at a time (a
      // pattern spanning lines backtracks badly on long blank runs).
      .split("\n")
      .filter((line) => !/^[ \t]*(-{3,}|\|?[ \t:|-]*-[ \t:|-]*\|?)[ \t]*$/.test(line) || line.trim() === "")
      .join("\n")
      // Indentation was JSX nesting, not meaning.
      .replace(/^[ \t]+/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

function frontmatterTitle(source: string): { title: string | null; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(source);
  if (!m) return { title: null, body: source };
  const title = /^title:\s*(.+)$/m.exec(m[1]!)?.[1]?.trim().replace(/^["']|["']$/g, "") ?? null;
  return { title, body: source.slice(m[0].length) };
}

function exportedTitle(body: string): string | null {
  return /^export const title = "([^"]+)";?$/m.exec(body)?.[1] ?? null;
}

function stripModuleLines(body: string): string {
  return body.replace(/^(import|export) .*$/gm, "");
}

/** Pages built from markdown headings. Text before the first heading is the intro. */
function headingSections(body: string, introHeading: string): MdxSection[] {
  const sections: MdxSection[] = [];
  let heading = introHeading;
  let anchor: string | null = null;
  let lines: string[] = [];
  const flush = () => {
    const text = plainText(lines.join("\n"));
    if (text) sections.push({ heading, anchor, text });
  };
  let inFence = false;
  for (const line of body.split("\n")) {
    if (line.startsWith("```")) inFence = !inFence;
    const h = inFence ? null : /^(#{1,4})\s+(.+?)\s*#*$/.exec(line);
    if (h) {
      flush();
      heading = plainText(h[2]!);
      anchor = slugify(heading);
      lines = [];
    } else {
      lines.push(line);
    }
  }
  flush();
  return sections;
}

/** Pages built from `<Section id number title>` blocks (the guest legal texts). */
function sectionBlocks(body: string, introHeading: string): MdxSection[] {
  const sections: MdxSection[] = [];
  const re = /<Section\s+((?:"[^"]*"|'[^']*'|[^>"'])*)>([\s\S]*?)<\/Section\s*>/g;
  const attr = (attrs: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, "s").exec(attrs)?.[2] ?? null;
  const first = body.search(/<Section\s/);
  const intro = plainText(first === -1 ? body : body.slice(0, first));
  if (intro) sections.push({ heading: introHeading, anchor: null, text: intro });
  for (const m of body.matchAll(re)) {
    const attrs = m[1]!;
    const number = attr(attrs, "number");
    const title = attr(attrs, "title") ?? "";
    const text = plainText(m[2]!);
    if (text) sections.push({ heading: number ? `${number}. ${title}` : title, anchor: attr(attrs, "id"), text });
  }
  return sections;
}

export function parseMdx(source: string, fallbackTitle: string): MdxPage {
  const { title: fmTitle, body: afterFrontmatter } = frontmatterTitle(source);
  const title = fmTitle ?? exportedTitle(afterFrontmatter) ?? fallbackTitle;
  const body = stripModuleLines(afterFrontmatter);
  const sections = /<Section\s/.test(body) ? sectionBlocks(body, title) : headingSections(body, title);
  return { title, sections };
}

/**
 * Cut a long section into pieces of at most `max` characters on paragraph
 * boundaries, so one search hit is a readable passage rather than a page.
 */
export function splitLong(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const pieces: string[] = [];
  let current = "";
  for (const para of text.split(/\n\n+/)) {
    if (current && current.length + para.length + 2 > max) {
      pieces.push(current);
      current = "";
    }
    current = current ? `${current}\n\n${para}` : para;
    while (current.length > max) {
      pieces.push(current.slice(0, max));
      current = current.slice(max);
    }
  }
  if (current) pieces.push(current);
  return pieces;
}
