import { knowsPolicyVersion } from "@openbookings/pricing";
import type { LegalDocument, LegalFacts } from "./types";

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
  freeCancellationFlexHours: { label: "Free cancellation Flex hours", kind: "applied", documents: ["terms", "host-agreement"] },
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
  signRequestDays: { label: "Sign request days", kind: "applied", documents: ["host-agreement", "host-privacy"] },
  recentSearchDays: { label: "Recent search days", kind: "applied", documents: ["privacy"] },
  hostRecordYears: { label: "Host record years", kind: "applied", documents: ["host-privacy"] },
  supportBotDays: { label: "Support bot days", kind: "applied", documents: ["privacy", "host-privacy"] },
} as const satisfies Record<string, { label: string; kind: "applied" | "stated"; documents: readonly LegalDocument[] }>;

/** How a text writes each unit after its number. Also after "thirty (30)". English only. */
const UNITS = {
  Percent: String.raw`\s?(?:%|per ?cent\b)`,
  Minutes: String.raw`[\s-]minutes?\b`,
  Hours: String.raw`[\s-]hours?\b`,
  Days: String.raw`[\s-](?:(?:calendar|business|working) )?days?\b`,
  Months: String.raw`[\s-]months?\b`,
  Years: String.raw`[\s-]years?\b`,
};

/**
 * Why these facts and this English text don't belong together. Empty when they do.
 * shortcut: a figure the text also uses for another rule ("30 days") can't be told apart, upgrade when a wrong fact gets through.
 */
export function factProblems(document: LegalDocument, text: string, facts: LegalFacts): string[] {
  return Object.entries(facts).flatMap(([key, value]) => {
    const fact = LEGAL_FACTS[key as keyof typeof LEGAL_FACTS];
    if (!fact) return [`"${key}" is not a known fact`];
    if (!(fact.documents as readonly LegalDocument[]).includes(document)) return [`${fact.label} does not belong in ${document}`];
    if (key === "cancellationPolicy") return knowsPolicyVersion(String(value)) ? [] : [`${fact.label}: no rules called "${value}"`];
    const unit = key.match(/[A-Z][a-z]+$/)![0] as keyof typeof UNITS;
    const stated = new RegExp(`(?<!\\d|\\d[.,])${String(value).replace(".", "\\.")}\\)?${UNITS[unit]}`, "i");
    return stated.test(text) ? [] : [`${fact.label}: ${value} ${unit.toLowerCase()} is not in the text`];
  });
}
