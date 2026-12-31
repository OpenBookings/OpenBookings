/**
 * The percentages, dates and numbers of nights or days in a text, as keys that
 * compare across languages and notations: "16 December", "16. Dezember" and
 * "2026-12-16" are all "date:12-16". Amounts are read in ../../reply-check.ts.
 */

const LOCALES = ["en", "nl", "de", "fr"];
const plain = (s: string) => s.toLowerCase().replace(/\.$/, "");
const MONTHS = new Map<string, number>();
for (const locale of LOCALES) {
  for (const month of ["long", "short"] as const) {
    // Written with a day: some languages give a month another form then.
    const format = new Intl.DateTimeFormat(locale, { day: "numeric", month, timeZone: "UTC" });
    for (let m = 0; m < 12; m++) {
      const name = format.formatToParts(Date.UTC(2026, m, 1)).find((p) => p.type === "month")!.value;
      MONTHS.set(plain(name), m + 1);
    }
  }
}
const MONTH = [...MONTHS.keys()].sort((a, b) => b.length - a.length).join("|");

// Not "een", "ein" and "un": those mostly mean "a".
const WORDS: Record<string, number> = { one: 1, één: 1 };
for (const [i, words] of [
  "two twee zwei deux", "three drie drei trois", "four vier quatre", "five vijf fünf cinq", "six zes sechs",
  "seven zeven sieben sept", "eight acht huit", "nine negen neun neuf", "ten tien zehn dix", "eleven elf onze",
  "twelve twaalf zwölf douze", "thirteen dertien dreizehn treize", "fourteen veertien vierzehn quatorze",
].entries()) {
  for (const w of words.split(" ")) WORDS[w] = i + 2;
}
const WORD = Object.keys(WORDS).join("|");

const DAY = String.raw`(\d{1,2})(?:\.|st|nd|rd|th|er|e)?`;
const JOIN = String.raw`(?:and|to|until|en|tot en met|tot|und|bis|et|au|-|–|\/|,)`;
const DAY_MONTH = new RegExp(String.raw`(?<![\d.,])(?:${DAY}\s*${JOIN}\s*)?${DAY}\s*(?:of |de )?(${MONTH})(?!\p{L})`, "giu");
const MONTH_DAY = new RegExp(String.raw`(?<!\p{L})(${MONTH})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?![\d.,]*\d|\p{L})`, "giu");
const ISO = /(?<!\d)\d{4}-(\d{2})-(\d{2})(?!\d)/g;
const NUMERIC = /(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}(?!\d)/g;
const PERCENT = /(\d+(?:[.,]\d+)?)\s?(?:%|per ?cent\b|procent\b|prozent\b|pour cent\b)/gi;
// "24/12", but not "24/7". Below 13 it could be a fraction or a score.
const DAY_SLASH = /(?<![\d/.,-])(1[3-9]|2\d|3[01])\/(0?[1-9]|1[0-2])(?![\d/]|[.,-]\d)/g;
/** After one of these the number counts something else: "€590 per night", "24 hours a day". */
const EACH = "per|a|an|each|every|for|pro|am|für|jede[rn]?|voor|elke|iedere|par|pour|chaque";
// Up to two words between, as in "2 nicht genutzten Nächte", but no other number.
const COUNT = new RegExp(
  String.raw`(?<![\d.,:\p{L}]|€\s?)(\d{1,3}|${WORD})[\s-]+(?:(?!(?:${WORD}|${MONTH}|${EACH})(?!\p{L}))[\p{L}'’]+\s+){0,2}?(?:(nights?|nachten|nacht|nächten?|nuits?)|(days?|dagen|dag|tagen?|tag|jours?))(?!\p{L})`,
  "giu",
);

const two = (n: number | string) => String(n).padStart(2, "0");
const dateKey = (month: number | string, day: number | string) => `date:${two(month)}-${two(day)}`;

export function numbersIn(text: string): Set<string> {
  const keys = new Set<string>();
  for (const m of text.matchAll(PERCENT)) keys.add(`percent:${Number(m[1]!.replace(",", "."))}`);
  for (const m of text.matchAll(ISO)) keys.add(dateKey(m[1]!, m[2]!));
  for (const m of text.matchAll(NUMERIC)) if (Number(m[2]) <= 12) keys.add(dateKey(m[2]!, m[1]!));
  for (const m of text.matchAll(DAY_SLASH)) if (m[0] !== "24/7") keys.add(dateKey(m[2]!, m[1]!));
  for (const m of text.matchAll(DAY_MONTH)) {
    // "Step 2 may take a while": the verb, not the month.
    if (m[3] === "may") continue;
    const month = MONTHS.get(plain(m[3]!))!;
    if (m[1]) keys.add(dateKey(month, m[1]));
    keys.add(dateKey(month, m[2]!));
  }
  for (const m of text.matchAll(MONTH_DAY)) {
    if (m[1] !== "may") keys.add(dateKey(MONTHS.get(plain(m[1]!))!, m[2]!));
  }
  for (const m of text.matchAll(COUNT)) {
    const n = WORDS[m[1]!.toLowerCase()] ?? Number(m[1]);
    keys.add(`${m[2] ? "nights" : "days"}:${n}`);
  }
  return keys;
}

/** Every date of a stay, arrival and departure included. */
export function stayDates(arrival: string, departure: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${arrival}T00:00:00Z`); t <= Date.parse(`${departure}T00:00:00Z`); t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/** "date:12-16" as the model wrote it, for the reason it gets. */
export const readable = (key: string) => {
  const [kind, value] = key.split(":") as [string, string];
  return kind === "percent" ? `${value}%` : kind === "date" ? `the date ${value} (month-day)` : `${value} ${kind}`;
};
