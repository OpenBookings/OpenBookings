import { knowsPolicyVersion } from "@openbookings/pricing";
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

/**
 * Why these facts and this text don't belong together. Empty when they do.
 * shortcut: a figure the text also uses for another rule ("30 days") can't be told apart, upgrade when a wrong fact gets through.
 */
export function factProblems(document: LegalDocument, text: string, facts: LegalFacts, locale: LegalLocale = "en"): string[] {
  return Object.entries(facts).flatMap(([name, value]) => {
    const wrong = valueProblem(document, name, value);
    if (wrong) return [wrong];
    const unit = factUnit(name as FactKey);
    if (!unit) return [];
    const pattern = UNITS[name.match(/[A-Z][a-z]+$/)![0] as keyof typeof UNITS][locale];
    const number = factNumber(value as number, locale);
    const stated = new RegExp(`(?<!\\d|\\d[.,])${number.replace(".", "\\.")}\\)?${pattern}`, "i");
    return stated.test(text) ? [] : [`${LEGAL_FACTS[name as FactKey].label}: ${number} ${unit.name} is not in the text`];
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
