/**
 * The Host Agreement as one self-contained HTML file: the copy attached to the
 * email a host (or the person who accepted for them) gets after accepting.
 *
 * Next renders the agreement's MDX for the web page, but a server action
 * cannot render React to a string (`react-dom/server` is not available in the
 * React Server Components layer). So each version's copy is generated from its
 * MDX ahead of time by this converter (`bun run scripts/render-host-agreement-copy.ts
 * <version>`), stored next to the text as `en.copy.json`, and a test checks the
 * stored copy still matches the MDX.
 *
 * The converter covers exactly what the agreement's MDX uses: `export const
 * title`, `<Lead>`, `<Panel>`, `<Section id number title>`, `###` headings,
 * paragraphs, `- ` lists, tables, `**bold**`, `*italic*` and `[links](url)`.
 * Anything else throws, so a new construct can't silently drop from the copy.
 */

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Inline markdown on one line of text: escape first, then bold, italic and links. */
function inline(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*(?!\s)(.+?)\*(?!\w)/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) => {
      const safe = /^(https?:|mailto:|\/)/.test(href.replaceAll("&amp;", "&")) ? href : "#";
      return `<a href="${safe}">${label}</a>`;
    });
}

function attr(tag: string, name: string): string | undefined {
  return new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
}

function tableHtml(lines: string[]): string {
  const cells = (line: string) =>
    line
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((c) => c.trim());
  const [head, separator, ...body] = lines;
  if (!head || !separator || !/^\|?\s*:?-+/.test(separator)) throw new Error(`Not a table: ${lines[0]}`);
  const th = cells(head).map((c) => `<th>${inline(c)}</th>`).join("");
  const rows = body.map((l) => `<tr>${cells(l).map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("");
  return `<table><thead><tr>${th}</tr></thead><tbody>${rows}</tbody></table>`;
}

/** The agreement's body as HTML, and its title. */
export function hostAgreementMdxToHtml(mdx: string): { title: string; body: string } {
  let title = "Host Agreement";
  const out: string[] = [];
  const blocks = mdx.replace(/\r\n/g, "\n").split(/\n\s*\n/);

  for (const raw of blocks) {
    const block = raw.trim();
    if (!block) continue;

    const exported = /^export const title = "([^"]*)";?$/.exec(block);
    if (exported) {
      title = exported[1]!;
      continue;
    }
    if (block === "<Lead>") out.push(`<div class="lead">`);
    else if (block === "<Panel>") out.push(`<div class="panel">`);
    else if (block === "</Lead>" || block === "</Panel>") out.push(`</div>`);
    else if (block === "</Section>") out.push(`</section>`);
    else if (/^<Section\b[^>]*>$/.test(block)) {
      const id = attr(block, "id") ?? "";
      const number = attr(block, "number");
      const heading = attr(block, "title") ?? "";
      out.push(
        `<section id="${escapeHtml(id)}"><h2>${escapeHtml(number ? `${number}. ${heading}` : heading)}</h2>`,
      );
    } else if (block.startsWith("<")) {
      throw new Error(`Unsupported MDX in the Host Agreement copy: ${block.slice(0, 60)}`);
    } else if (block.startsWith("### ")) {
      out.push(`<h3>${inline(block.slice(4))}</h3>`);
    } else if (block.startsWith("#")) {
      throw new Error(`Unsupported heading in the Host Agreement copy: ${block.slice(0, 60)}`);
    } else if (block.startsWith("|")) {
      out.push(tableHtml(block.split("\n")));
    } else if (block.startsWith("- ")) {
      const items = block.split(/\n(?=- )/).map((item) => item.slice(2).replace(/\s*\n\s*/g, " "));
      out.push(`<ul>${items.map((i) => `<li>${inline(i)}</li>`).join("")}</ul>`);
    } else {
      out.push(`<p>${inline(block.replace(/\s*\n\s*/g, " "))}</p>`);
    }
  }
  return { title, body: out.join("\n") };
}

const STYLE = `body{font-family:Georgia,'Times New Roman',serif;max-width:760px;margin:40px auto;padding:0 20px;color:#1a1a1a;line-height:1.6;font-size:15px}
h1{font-size:28px;margin:0 0 4px}h2{font-size:20px;margin:36px 0 12px}h3{font-size:16px;margin:24px 0 8px}
.meta{color:#555;font-size:13px;margin:0 0 28px}.lead,.panel{border:1px solid #ddd;border-radius:8px;padding:4px 20px;margin:0 0 28px;background:#fafafa}
table{border-collapse:collapse;width:100%;margin:0 0 16px;font-size:14px}th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}
a{color:#1a1a1a}`;

/** The whole copy: a standalone HTML document for one version. */
export function hostAgreementCopyHtml(
  mdx: string,
  version: { version: string; effectiveFrom: string },
): string {
  const { title, body } = hostAgreementMdxToHtml(mdx);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(`${title} ${version.version}`)}</title>
<style>${STYLE}</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
<p class="meta">Version ${escapeHtml(version.version)} · in force from ${escapeHtml(version.effectiveFrom)} · OpenBookings B.V.</p>
${body}
</body>
</html>
`;
}

/** Where a version's generated copy is stored, relative to the app. */
export function hostAgreementCopyPath(version: string): string {
  return `content/legal/host-agreement/${version}/en.copy.json`;
}
