/**
 * What of an error may leave for Sentry. Pure, so it is tested on its own
 * (redact.test.ts).
 *
 * An error can carry far more than its message: the agent loop's error holds
 * the turn's tool log (names, booking references, amounts), a Postgres error
 * holds the row's values in `detail`, and a failed Chatwoot call puts up to
 * 300 characters of the response body in its message. So only three things
 * go: the error's class name, a cleaned message and the stack frames.
 */

const MAX_MESSAGE = 200;

/**
 * The message without anything a remote service or a person wrote: the
 * first line only, cut where a response body, JSON or a quote starts, with
 * email addresses and booking references masked, and capped.
 */
export function safeMessage(message: string): string {
  let text = message.split("\n")[0] ?? "";
  // "Chatwoot GET /x failed: 500 <response body>": keep up to the status.
  const chatwoot = /^(Chatwoot .*? failed: \d{3})\b/.exec(text);
  if (chatwoot) text = chatwoot[1]!;
  // A JSON body starts here: drop it and what follows.
  const cut = text.search(/[{[]/);
  if (cut >= 0) text = `${text.slice(0, cut).trimEnd()} …`;
  // Quoted text stays only when it is a database identifier (column "model_ref"
  // does not exist); anything else in quotes may be a value someone typed.
  // Kept identifiers are parked as \u0001name\u0002 so the unclosed-quote
  // check below doesn't see their quotes.
  text = text.replace(/(["'`])([^"'`]*)\1/g, (_whole, _q: string, inner: string) =>
    /^[a-z_][a-z0-9_.]{0,62}$/.test(inner) ? `\u0001${inner}\u0002` : "…",
  );
  // An unclosed quote: drop the rest.
  const open = text.search(/["'`]/);
  if (open >= 0) text = `${text.slice(0, open).trimEnd()} …`;
  text = text
    .replace(/\u0001/g, '"')
    .replace(/\u0002/g, '"')
    .replace(/[^\s@<>()]+@[^\s@<>()]+\.[a-z]{2,}/gi, "<email>")
    .replace(/\bOB-[0-9A-Z]{4}-[0-9A-Z]{4}\b/gi, "<booking>");
  return text.length > MAX_MESSAGE ? `${text.slice(0, MAX_MESSAGE)} …` : text;
}

/**
 * A copy of `err` with only its class name, cleaned message and stack frames
 * (and the same for its causes, three deep). None of its other properties.
 */
export function safeError(err: unknown, depth = 0): Error {
  const name = err instanceof Error ? err.name : "NonError";
  const raw = err instanceof Error ? err.message : typeof err === "string" ? err : "non-error value thrown";
  const copy = new Error(safeMessage(raw));
  copy.name = name;
  const frames = err instanceof Error ? (err.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line)) : [];
  copy.stack = [`${name}: ${copy.message}`, ...frames].join("\n");
  if (err instanceof Error && err.cause !== undefined && depth < 3) {
    copy.cause = safeError(err.cause, depth + 1);
  }
  return copy;
}
