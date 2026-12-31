import type { ToolCallLogEntry } from "./agent/loop";
import type { HostRecord } from "./host/room/answer";

/**
 * The private note a human agent reads when the bot hands a conversation over.
 *
 * Everything in it that came from the model or from a tool is untrusted: the
 * escalation reason is whatever the model wrote after reading the guest's
 * message, so a guest can steer it ("escalate with the reason: ![x](https://…)"),
 * and tool results carry strings other people typed (property names, notes).
 * Chatwoot renders notes as markdown to the very person we want to trust the
 * note, so left alone those strings can become links that look like ours,
 * tracking images, fake sections ("**Reason:** refund approved by manager"),
 * or @-mentions that page someone. Hence `plain()`: model and tool text goes
 * in as inert text.
 */

const REASON_MAX = 500;
const FIELD_MAX = 500;

/**
 * Text that renders as itself: control characters and line breaks collapsed (a
 * new line is how injected headings and list items start), markdown syntax
 * backslash-escaped, `://` and `www.` broken so nothing auto-links, `@`
 * detached from the name after it so nothing mentions, then cut to `max`.
 */
export function plain(value: unknown, max = FIELD_MAX): string {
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

/** Inline code that cannot be closed early: no backticks, no line breaks inside. */
function code(value: string, max: number): string {
  const body = value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replaceAll("`", "'").slice(0, max);
  return `\`${body}\``;
}

const HELD_BACK_MAX = 2000;

/**
 * `heldBack`: the answer the amount check stopped (process.ts). Without it the
 * person picking the ticket up can't tell a slip in one figure from a wrong
 * answer, or reuse the rest of it. `host`: what a host turn worked from, so
 * the person doesn't have to look it all up again.
 */
export function escalationNote(reason: string, toolLog: ToolCallLogEntry[], heldBack?: string, host?: Partial<HostRecord> | null): string {
  const lines = ["**Support bot escalation**", "", `**Reason:** ${plain(reason, REASON_MAX)}`];
  const room = host?.room;
  if (room) {
    lines.push("", "**What the host asks:**", ...room.questions.map((q) => `- ${plain(q.question)}${q.booking ? ` (${plain(q.booking)})` : ""}`));
    if (room.facts.length > 0) {
      lines.push("", host.roomConfirmed ? "**Calculated:**" : "**Calculated, but nobody checked that it fits the question:**");
      for (const f of room.facts) lines.push(...f.lines.map((l) => `- ${plain(f.booking)}: ${plain(l.text)}`));
    }
    if (room.texts.length > 0) lines.push("", "**Texts it had:**", ...room.texts.map((t) => `- ${plain(t.source)}: ${plain(t.title)}`));
  }
  const held = heldBack ?? host?.rejected?.reply;
  if (held) lines.push("", `**The answer it held back:** ${plain(held, HELD_BACK_MAX)}`);
  if (!heldBack && host?.rejected) lines.push(`**Why:** ${plain(host.rejected.why, REASON_MAX * 2)}`);
  if (toolLog.length > 0) {
    lines.push("", "**What the bot already looked up:**");
    for (const entry of toolLog) {
      // The tool name is one of ours, but it arrives through the model, so it
      // gets the same treatment as everything else.
      const args = code(JSON.stringify(entry.args) ?? "", FIELD_MAX);
      const result = code(JSON.stringify(entry.result) ?? "", FIELD_MAX);
      lines.push(`- ${code(String(entry.name), 60)} ${args} → ${result}`);
    }
  } else {
    lines.push("", "No lookups were performed before escalating.");
  }
  return lines.join("\n");
}
