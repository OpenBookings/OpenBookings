import { convertLexicalToHTML, type HTMLConvertersFunction } from "@payloadcms/richtext-lexical/html";
import { convertLexicalToPlaintext } from "@payloadcms/richtext-lexical/plaintext";
import type { SerializedEditorState, SerializedLexicalNode } from "@payloadcms/richtext-lexical/lexical";

export type Heading = { id: string; title: string };

/** A heading's address on the page: its title, without the number, which moves when a section is added. */
export function headingId(heading: string): string {
  return heading
    .replace(/^\d+\.(\d+\.?)*\s+/, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

const plain = (children: SerializedLexicalNode[]) =>
  convertLexicalToPlaintext({ data: { root: { children } } as unknown as SerializedEditorState }).trim();

/** The text as HTML, and its sections for the table of contents. */
export function renderText(text: SerializedEditorState): { html: string; headings: Heading[] } {
  const headings: Heading[] = [];
  const used = new Map<string, number>();

  const converters: HTMLConvertersFunction = ({ defaultConverters }) => ({
    ...defaultConverters,
    heading: ({ node, nodesToHTML }) => {
      const title = plain(node.children);
      const base = headingId(title);
      const count = (used.get(base) ?? 0) + 1;
      used.set(base, count);
      const id = count === 1 ? base : `${base}-${count}`;
      if (node.tag === "h2") headings.push({ id, title });
      // The page's own title is the only h1.
      const tag = node.tag === "h1" ? "h2" : node.tag;
      return `<${tag} id="${id}">${nodesToHTML({ nodes: node.children }).join("")}</${tag}>`;
    },
    // Payload's own table converters put borders and padding in every cell.
    table: ({ node, nodesToHTML }) => `<div class="table"><table>${nodesToHTML({ nodes: node.children }).join("")}</table></div>`,
    tablerow: ({ node, nodesToHTML }) => `<tr>${nodesToHTML({ nodes: node.children }).join("")}</tr>`,
    tablecell: ({ node, nodesToHTML }) => {
      const cell = node as unknown as { headerState?: number; children: SerializedLexicalNode[] };
      const content = nodesToHTML({ nodes: cell.children }).join("").replace(/^<p>|<\/p>$/g, "").trim();
      return cell.headerState ? `<th scope="col">${content}</th>` : `<td>${content}</td>`;
    },
  });

  return { html: convertLexicalToHTML({ data: text, converters, disableContainer: true }), headings };
}

const longDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** "1 March 2027", from YYYY-MM-DD. */
export const formatDay = (day: string) => longDate.format(new Date(`${day}T00:00:00Z`));

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** One self-contained file: attached to the email after accepting, and shown in the business app. */
export function copyHtml(v: { title: string; version: string; effectiveFrom: string; url: string; text: SerializedEditorState }): string {
  // It is read in an email and in a frame: links go to the site itself, in a tab of their own.
  const html = renderText(v.text)
    .html.replaceAll('<a href="/', `<a href="${new URL(v.url).origin}/`)
    .replace(/<a href="(?!#)/g, '<a target="_blank" rel="noopener" href="');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(v.title)} ${escape(v.version)}</title>
<style>
body { margin: 0 auto; padding: 24px; max-width: 42rem; font: 16px/1.6 system-ui, sans-serif; color: #1c1c1c; background: #fff; overflow-wrap: break-word; }
h1, h2, h3 { line-height: 1.25; }
h2 { margin-top: 2.5rem; }
h3 { margin-top: 1.75rem; font-size: 1.05rem; }
a { color: inherit; }
.table { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-size: 0.875rem; }
th, td { padding: 8px 12px; border-bottom: 1px solid #ddd; text-align: left; vertical-align: top; }
.about { color: #595959; font-size: 0.875rem; }
</style>
</head>
<body>
<h1>${escape(v.title)}</h1>
<p class="about">Version ${escape(v.version)}, from ${formatDay(v.effectiveFrom)}<br>${escape(v.url)}</p>
${html}
</body>
</html>
`;
}
