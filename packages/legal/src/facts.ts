import { knowsPolicyVersion, policyRules } from "@openbookings/pricing";
import type { LegalDocument, LegalFacts, LegalLocale } from "./types";

/**
 * The facts a text states that matter to the product, and the documents that
 * state them. "applied": the code acts on it. "stated": people apply it, no
 * code does. `cancellationPolicy` names a row of packages/pricing/src/policy-rules.ts;
 * the rest are numbers, and a key's last word is the unit.
 *
 * Facts are part of a version's hash and can't be added to it later.
 */
export const LEGAL_FACTS = {
  cancellationPolicy: { label: "Cancellation policy", kind: "applied", documents: ["host-agreement", "terms"] },
  commissionPercent: { label: "Commission percent", kind: "applied", documents: ["host-agreement"] },
  commissionNoticeDays: { label: "Commission notice days", kind: "applied", documents: ["host-agreement"] },
  terminationNoticeDays: { label: "Termination notice days", kind: "applied", documents: ["host-agreement"] },
  freeCancellationFlexHours: { label: "Free cancellation Flex hours", kind: "applied", documents: ["host-agreement"] },
  freeCancellationStandardDays: { label: "Free cancellation Standard days", kind: "applied", documents: ["host-agreement"] },
  hostRefundReviewDays: { label: "Host refund review days", kind: "stated", documents: ["host-agreement"] },
  guestProblemReportHours: { label: "Guest problem report hours", kind: "stated", documents: ["terms", "host-agreement"] },
  hostFixWindowMinutes: { label: "Host fix window minutes", kind: "stated", documents: ["host-agreement"] },
  exceptionAnswerHours: { label: "Exception answer hours", kind: "applied", documents: ["terms", "host-agreement"] },
  nonRefundableAdvicePercent: { label: "Non-refundable advice percent", kind: "applied", documents: ["host-agreement"] },
  reviewOpensHours: { label: "Review opens hours", kind: "applied", documents: ["terms", "host-agreement"] },
  reviewWindowDays: { label: "Review window days", kind: "applied", documents: ["terms", "host-agreement"] },
  moderationDeadlineHours: { label: "Moderation deadline hours", kind: "applied", documents: ["terms", "privacy", "host-agreement"] },
  moderationRecordMonths: { label: "Moderation record months", kind: "applied", documents: ["privacy", "host-privacy"] },
  consentYears: { label: "Consent years", kind: "applied", documents: ["privacy", "host-privacy"] },
  messageDays: { label: "Message days", kind: "applied", documents: ["privacy", "host-privacy"] },
  appGuestNameDays: { label: "App guest name days", kind: "applied", documents: ["privacy"] },
  hostSessionHours: { label: "Host session hours", kind: "applied", documents: ["host-privacy"] },
  invitationDays: { label: "Invitation days", kind: "applied", documents: ["host-privacy"] },
  invitationKeptDays: { label: "Invitation kept days", kind: "applied", documents: ["host-privacy"] },
  signRequestDays: { label: "Sign request days", kind: "applied", documents: ["host-privacy"] },
  recentSearchDays: { label: "Recent search days", kind: "applied", documents: ["privacy"] },
  hostRecordYears: { label: "Host record years", kind: "applied", documents: ["host-privacy"] },
  supportBotDays: { label: "Support bot days", kind: "applied", documents: ["privacy", "host-privacy"] },
} as const satisfies Record<string, { label: string; kind: "applied" | "stated"; documents: readonly LegalDocument[] }>;

export type FactKey = keyof typeof LEGAL_FACTS;

/** What a document has to state. */
export const documentFacts = (document: LegalDocument): FactKey[] =>
  (Object.keys(LEGAL_FACTS) as FactKey[]).filter((key) => (LEGAL_FACTS[key].documents as readonly LegalDocument[]).includes(document));

/** The highest number that makes sense per unit, and how each language writes the unit after its number. Also after "thirty (30)". */
const UNITS = {
  Percent: { max: 100, step: 0.1, en: String.raw`\s?(?:%|per ?cent\b)`, nl: String.raw`\s?(?:%|procent\b)`, fr: String.raw`\s?(?:%|pour ?cent\b)` },
  Minutes: { max: 1440, step: 1, en: String.raw`[\s-]minutes?\b`, nl: String.raw`[\s-]minu(?:ut|ten)\b`, fr: String.raw`[\s-]minutes?\b` },
  Hours: { max: 720, step: 1, en: String.raw`[\s-]hours?\b`, nl: String.raw`[\s-](?:uur|uren)\b`, fr: String.raw`[\s-]heures?\b` },
  Days: { max: 1095, step: 1, en: String.raw`[\s-](?:(?:calendar|business|working) )?days?\b`, nl: String.raw`[\s-](?:kalender|werk)?dag(?:en)?\b`, fr: String.raw`[\s-]jours?\b` },
  Months: { max: 120, step: 1, en: String.raw`[\s-]months?\b`, nl: String.raw`[\s-]maand(?:en)?\b`, fr: String.raw`[\s-]mois\b` },
  Years: { max: 100, step: 1, en: String.raw`[\s-]years?\b`, nl: String.raw`[\s-]ja(?:ar|ren)\b`, fr: String.raw`[\s-](?:ans?|années?)\b` },
};

/** The unit and limits of a fact, or null for the one that names a set of rules. */
export function factUnit(key: FactKey): { name: string; min: number; max: number; step: number } | null {
  if (key === "cancellationPolicy") return null;
  const name = key.match(/[A-Z][a-z]+$/)![0] as keyof typeof UNITS;
  const { max, step } = UNITS[name];
  return { name: name.toLowerCase(), min: step, max, step };
}

/** 4.5, or 4,5 in Dutch and French. */
export const factNumber = (value: number, locale: LegalLocale): string => (locale === "en" ? String(value) : String(value).replace(".", ","));

const unitOf = (key: string, locale: LegalLocale) => UNITS[key.match(/[A-Z][a-z]+$/)![0] as keyof typeof UNITS][locale];

/** How often a text has each number with this unit: "30" → 2 for "30 days ... thirty (30) days". */
function numbersIn(text: string, unit: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [, number] of text.matchAll(new RegExp(`(?<!\\d|\\d[.,])(\\d+(?:[.,]\\d+)?)\\)?${unit}`, "gi"))) counts.set(number!, (counts.get(number!) ?? 0) + 1);
  return counts;
}

/** Why these facts and this text don't belong together. Empty when they do. */
export function factProblems(document: LegalDocument, text: string, facts: LegalFacts, locale: LegalLocale = "en"): string[] {
  const rules = facts.cancellationPolicy && knowsPolicyVersion(facts.cancellationPolicy) ? policyRules(facts.cancellationPolicy).freeCancellationHours : null;
  const ruled: LegalFacts = rules ? { freeCancellationFlexHours: rules.flex, freeCancellationStandardDays: rules.standard / 24 } : {};
  return Object.entries(facts).flatMap(([name, value]) => {
    const wrong = valueProblem(document, name, value);
    if (wrong) return [wrong];
    const key = name as FactKey;
    const unit = factUnit(key);
    if (!unit) return [];
    if (ruled[key] !== undefined && ruled[key] !== value) return [`${LEGAL_FACTS[key].label}: ${facts.cancellationPolicy} says ${ruled[key]}`];
    const number = factNumber(value as number, locale);
    return numbersIn(text, unitOf(key, locale)).has(number) ? [] : [`${LEGAL_FACTS[key].label}: ${number} ${unit.name} is not in the text`];
  });
}

/** Short lines of which every number with a unit has to be one of the facts ("In short", beside Accept). */
export function inShortProblems(lines: string[], facts: LegalFacts, locale: LegalLocale): string[] {
  return (Object.keys(UNITS) as (keyof typeof UNITS)[]).flatMap((unit) => {
    const known = Object.entries(facts).flatMap(([key, value]) => (typeof value === "number" && key.endsWith(unit) ? [factNumber(value, locale)] : []));
    return [...numbersIn(lines.join("\n"), UNITS[unit][locale]).keys()].filter((number) => !known.includes(number)).map((number) => `In short says ${number} ${unit.toLowerCase()}, which is none of the facts`);
  });
}

/**
 * Whether the numbers of a new text moved with its facts. "30 days" can be
 * about several rules, so a fact that is somewhere in the text proves little:
 * this looks at what changed since the version before. A placeholder in the
 * text as it was written (`raw`) ties the two together and settles it.
 */
export function factChangeProblems(
  after: { text: string; raw: string; facts: LegalFacts },
  before: { text: string; facts: LegalFacts },
  locale: LegalLocale,
): string[] {
  type Change = { key: FactKey; from: string; to: string };
  const byUnit = new Map<string, Change[]>();
  for (const key of Object.keys(after.facts) as FactKey[]) {
    const [from, to] = [before.facts[key], after.facts[key]];
    if (!factUnit(key) || typeof from !== "number" || typeof to !== "number") continue;
    const unit = unitOf(key, locale);
    byUnit.set(unit, [...(byUnit.get(unit) ?? []), { key, from: factNumber(from, locale), to: factNumber(to, locale) }]);
  }

  return [...byUnit].flatMap(([unit, facts]) => {
    const [old, now] = [numbersIn(before.text, unit), numbersIn(after.text, unit)];
    const more = (number: string) => (now.get(number) ?? 0) - (old.get(number) ?? 0);
    const changed = facts.filter((f) => f.from !== f.to);
    const name = factUnit(facts[0]!.key)!.name;
    // A number of this kind that appeared without a fact that explains it.
    const unexplained = [...now.keys()].some((number) => more(number) > 0 && !changed.some((f) => f.to === number));
    return facts.flatMap(({ key, from, to }) => {
      const placeholder = `{{facts.${key}}}`;
      if (after.raw.includes(placeholder)) return [];
      const { label } = LEGAL_FACTS[key];
      if (from !== to) {
        const alike = (side: "from" | "to", value: string) => changed.filter((f) => f[side] === value).length;
        const moved = more(to) >= alike("to", to) && -more(from) >= alike("from", from);
        return moved ? [] : [`${label} went from ${from} to ${to}, but the text didn't change with it. Write ${placeholder} where it belongs.`];
      }
      const lost = more(to) < 0 && unexplained && now.has(to) && !changed.some((f) => f.from === to);
      return lost ? [`The text says ${to} ${name} less often, and ${label} is still ${to}. Change it too, or write ${placeholder} where it belongs.`] : [];
    });
  });
}

/** Why a fact can't have this value in this document, or null. */
export function valueProblem(document: LegalDocument, name: string, value: unknown): string | null {
  if (!Object.hasOwn(LEGAL_FACTS, name)) return `"${name}" is not a known fact`;
  const key = name as FactKey;
  const fact = LEGAL_FACTS[key];
  if (!documentFacts(document).includes(key)) return `${fact.label} does not belong in ${document}`;
  const unit = factUnit(key);
  if (!unit) return knowsPolicyVersion(String(value)) ? null : `${fact.label}: no rules called "${value}"`;
  const steps = Math.round((value as number) / unit.step);
  const allowed = typeof value === "number" && value >= unit.min && value <= unit.max && Math.abs(value - steps * unit.step) < 1e-9;
  return allowed ? null : `${fact.label}: ${unit.step === 1 ? "a whole number" : "a number with one decimal"} from ${unit.min} to ${unit.max}`;
}
