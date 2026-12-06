import type { ToolCallLogEntry } from "./agent/loop";

/**
 * Last check before a reply goes out: every euro amount in it must be one the
 * bot was actually given. The prompt already says "never work out amounts
 * yourself"; this is what holds when the model does anyway. A made-up refund
 * figure is the most expensive thing the bot could say, so a reply that
 * fails goes to a person instead.
 *
 * An amount is "given" when it is:
 *  - a cents value in a tool result (any `*_cents` field, or a Stripe amount);
 *  - a euro amount written in a tool result's text (a help-docs passage);
 *  - a euro amount the guest or host wrote themselves (repeating it back is
 *    not inventing it).
 *
 * Only euro amounts are checked (€, EUR, euro), since that is the currency of
 * every booking today. Amounts the model calculated, such as a difference or a
 * sum, fail on purpose: the prompt forbids calculating, and a wrong
 * calculation looks exactly like a right one.
 */

/** Number keys that hold an amount in cents (tool results and Stripe summaries). */
const CENTS_KEY = /(_cents$|^amount$|^amountRefunded$|^amount_refunded$)/;

/**
 * Grouped thousands first ("1.234,56", "1,234.56", "1 234,56" with a
 * no-break space), and only with at least one group: alternation takes the
 * first branch that matches, so an optional group would read "€12550" as 125.
 */
const NUMBER = String.raw`\d{1,3}(?:[.,\u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const EURO_AMOUNT = new RegExp(
  String.raw`(?:€|\bEUR\b)\s?(${NUMBER})(?:,-)?|(${NUMBER})\s?(?:€|\bEUR\b|\beuros?\b)`,
  "gi",
);

/**
 * "1.234,56", "1,234.56", "125.50", "125,50", "125", "125,-" → cents. The last
 * separator followed by one or two digits is the decimal one; any other
 * separator groups thousands.
 */
export function toCents(raw: string): number | null {
  const text = raw.replace(/[\s\u00a0\u202f]/g, "");
  const m = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(text);
  if (!m) return null;
  const whole = m[1]!.replace(/[.,]/g, "");
  if (!/^\d+$/.test(whole)) return null;
  const fraction = (m[2] ?? "").padEnd(2, "0");
  return Number(whole) * 100 + Number(fraction || "0");
}

/** Every euro amount written in `text`, in cents. */
export function euroAmounts(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(EURO_AMOUNT)) {
    const cents = toCents((m[1] ?? m[2])!);
    if (cents !== null) out.push(cents);
  }
  return out;
}

/** The amounts a tool result vouches for: cents fields, and euro amounts in its strings. */
function givenByResult(value: unknown, key: string | null, into: Set<number>): void {
  if (typeof value === "number") {
    if (key !== null && CENTS_KEY.test(key) && Number.isInteger(value)) into.add(value);
  } else if (typeof value === "string") {
    for (const cents of euroAmounts(value)) into.add(cents);
  } else if (Array.isArray(value)) {
    for (const item of value) givenByResult(item, key, into);
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) givenByResult(v, k, into);
  }
}

/**
 * The first euro amount in `reply` nobody gave the bot, formatted for the
 * hand-off note, or null when every amount checks out.
 */
export function unsupportedAmount(
  reply: string,
  toolLog: ToolCallLogEntry[],
  ownTexts: string[],
): string | null {
  const stated = euroAmounts(reply);
  if (stated.length === 0) return null;
  const given = new Set<number>();
  for (const entry of toolLog) givenByResult(entry.result, null, given);
  for (const text of ownTexts) for (const cents of euroAmounts(text)) given.add(cents);
  const missing = stated.find((cents) => !given.has(cents));
  return missing === undefined ? null : `€${(missing / 100).toFixed(2)}`;
}
