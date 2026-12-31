/**
 * What a host ticket is about, for the person who picks it up: the line at the
 * top of every hand-off note. The sidebar shows the same through the `about`
 * and `about_url` attributes.
 *
 * No environment, no network.
 */

/** `text`: "OB-9BF6-209D · Hotel Name", or a listing's name. `url`: its page in the admin console. */
export type TicketAbout = { text: string; url?: string | null };

/**
 * Text that renders as itself: control characters and line breaks collapsed (a
 * new line is how injected headings and list items start), markdown syntax
 * backslash-escaped, `://` and `www.` broken so nothing auto-links, `@`
 * detached from the name after it so nothing mentions, then cut to `max`.
 */
export function plain(value: unknown, max = 500): string {
  const text = (typeof value === "string" ? value : String(value ?? ""))
    // Includes \n, \r, \t, NUL, U+2028/2029 and the zero-width and bidi
    // controls that make text read differently from how it is stored.
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
  // One pass, one escape rule. Everything that needs a backslash in front gets
  // exactly one, and the backslash itself is in the set, so no input can end up
  // with an unescaped one or be escaped twice.
  return text.replace(/[\\`*_{}[\]()<>#+!|~&@-]|:\/\/|\bwww\./gi, (m) => {
    if (m === "://") return ":\\/\\/";
    if (m.length === 4) return `${m.slice(0, 3)}\\.`; // www.  (case kept)
    return `\\${m}`;
  });
}

/** The note's "About" line and the blank line after it; nothing when no item is linked. */
export function aboutLines(about: TicketAbout | null | undefined): string[] {
  if (!about) return [];
  // The name is the host's own text; the link must come from our server, and only a plain one is made clickable.
  const link = about.url && /^https?:\/\/[^\s()[\]<>\\]+$/.test(about.url) ? ` · [Open in admin](${about.url})` : "";
  return [`**About:** ${plain(about.text)}${link}`, ""];
}
