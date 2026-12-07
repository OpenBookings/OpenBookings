/**
 * The markdown subset support replies may use: paragraphs, bullet and
 * numbered lists, **bold**, `inline code`, [links](https://…) and bare URLs.
 * Parsed into tokens that the chat renders as React elements, never as HTML,
 * so a reply can't inject markup. Links are limited to http(s) and
 * same-site paths.
 *
 * The assistant's replies are held to more: a link may only point at our own
 * sites (`trustedOrigins`). Its output is model text that has read the host's
 * bookings, so a clickable link elsewhere could carry that data off in its
 * URL. A URL to any other site stays plain text the host can still copy.
 * People's messages (the host's, the team's) keep any http(s) link.
 */

export type InlineToken =
  | { type: "text"; text: string }
  | { type: "bold"; children: InlineToken[] }
  | { type: "code"; text: string }
  | { type: "link"; href: string; internal: boolean; children: InlineToken[] };

export type Block =
  | { type: "paragraph"; children: InlineToken[] }
  | { type: "list"; ordered: boolean; items: InlineToken[][] };

/**
 * A safe href, and whether it stays inside the app: a `/path`, or an absolute
 * URL on `appOrigin`. Anything else (javascript:, data:, protocol-relative)
 * is null, and so is an external URL whose origin isn't in `trustedOrigins`
 * when that list is given.
 */
export function resolveHref(
  raw: string,
  appOrigin?: string,
  trustedOrigins?: readonly string[],
): { href: string; internal: boolean } | null {
  const href = raw.trim();
  if (href.startsWith("/") && !href.startsWith("//")) return { href, internal: true };
  try {
    const url = new URL(href);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (appOrigin && url.origin === appOrigin) {
      return { href: `${url.pathname}${url.search}${url.hash}`, internal: true };
    }
    if (trustedOrigins && !trustedOrigins.includes(url.origin)) return null;
    return { href: url.toString(), internal: false };
  } catch {
    return null;
  }
}

const INLINE = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

export function parseInline(text: string, appOrigin?: string, trustedOrigins?: readonly string[]): InlineToken[] {
  const tokens: InlineToken[] = [];
  let last = 0;
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0;
    if (index > last) tokens.push({ type: "text", text: text.slice(last, index) });
    const [whole, bold, code, linkText, linkHref, bare] = match;
    if (bold !== undefined) {
      tokens.push({ type: "bold", children: parseInline(bold, appOrigin, trustedOrigins) });
    } else if (code !== undefined) {
      tokens.push({ type: "code", text: code });
    } else if (linkText !== undefined && linkHref !== undefined) {
      const resolved = resolveHref(linkHref, appOrigin, trustedOrigins);
      tokens.push(
        resolved
          ? { type: "link", ...resolved, children: parseInline(linkText, appOrigin, trustedOrigins) }
          : { type: "text", text: whole },
      );
    } else if (bare !== undefined) {
      const resolved = resolveHref(bare, appOrigin, trustedOrigins);
      tokens.push(
        resolved ? { type: "link", ...resolved, children: [{ type: "text", text: bare }] } : { type: "text", text: bare },
      );
    }
    last = index + whole.length;
  }
  if (last < text.length) tokens.push({ type: "text", text: text.slice(last) });
  return tokens;
}

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;

export function parseMarkdown(text: string, appOrigin?: string, trustedOrigins?: readonly string[]): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) {
      blocks.push({ type: "paragraph", children: parseInline(paragraph.join("\n"), appOrigin, trustedOrigins) });
      paragraph = [];
    }
  };

  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    const item = bullet ?? numbered;
    if (item) {
      flush();
      const ordered = Boolean(numbered);
      const last = blocks.at(-1);
      const children = parseInline(item[1] ?? "", appOrigin, trustedOrigins);
      if (last?.type === "list" && last.ordered === ordered) last.items.push(children);
      else blocks.push({ type: "list", ordered, items: [children] });
    } else if (!line.trim()) {
      flush();
    } else {
      paragraph.push(line);
    }
  }
  flush();
  return blocks;
}
