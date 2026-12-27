import { headingId } from "@openbookings/site-config/legal";

/**
 * MDX (help docs) and Markdown (legal texts) → plain sections the search can
 * index and the model can read: `{ heading, anchor, text }`. JSX tags are
 * dropped and their children kept (a `<Callout>` warning is often the most
 * useful line on a page); links keep their words, not their targets.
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

function stripModuleLines(body: string): string {
  return body.replace(/^(import|export) .*$/gm, "");
}

/** Text before the first heading is the intro. */
function headingSections(body: string, introHeading: string, anchorOf: (heading: string) => string): MdxSection[] {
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
      anchor = anchorOf(heading);
      lines = [];
    } else {
      lines.push(line);
    }
  }
  flush();
  return sections;
}

export function parseMdx(source: string, fallbackTitle: string): MdxPage {
  const { title: fmTitle, body } = frontmatterTitle(source);
  const title = fmTitle ?? fallbackTitle;
  return { title, sections: headingSections(stripModuleLines(body), title, slugify) };
}

/**
 * A legal text as the legal site gives it: Markdown under one `# Title`. Only
 * its main sections are split: a question's words are often spread over one.
 */
export function parseLegal(text: string, title: string): MdxPage {
  const body = text.replace(/^# .*\n/, "").replace(/^#{3,} /gm, "");
  return { title, sections: headingSections(body, title, headingId) };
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
