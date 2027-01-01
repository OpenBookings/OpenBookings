import type { LegalDocument, LegalFacts } from "./types";

/**
 * What the published versions state, read from their own English text: each
 * entry holds only what a version added or changed. Where a text says nothing,
 * there is no fact; a fact can't be added to an imported version later.
 */
const IMPORTED_FACTS: Record<LegalDocument, readonly { from: string; facts: LegalFacts }[]> = {
  "host-agreement": [
    {
      from: "1.3",
      facts: {
        cancellationPolicy: "annex-b-2026-10-30-rev2",
        commissionPercent: 4.5,
        commissionNoticeDays: 30,
        terminationNoticeDays: 30,
        freeCancellationFlexHours: 24,
        freeCancellationStandardDays: 7,
        reviewOpensHours: 24,
        reviewWindowDays: 30,
      },
    },
    { from: "1.4", facts: { cancellationPolicy: "annex-b-2026-10-30-rev3" } },
    { from: "1.6", facts: { moderationDeadlineHours: 72 } },
    // Until 1.8 the 10% was a rule (B.4.2), not advice.
    { from: "1.9", facts: { nonRefundableAdvicePercent: 10 } },
    {
      from: "1.10",
      facts: {
        cancellationPolicy: "annex-b-2026-12-18-rev4",
        hostFixWindowMinutes: 30,
        hostRefundReviewDays: 14,
        guestProblemReportHours: 72,
        exceptionAnswerHours: 72,
      },
    },
  ],
  "host-privacy": [
    {
      from: "2026-12-12",
      facts: {
        hostSessionHours: 24,
        invitationDays: 7,
        invitationKeptDays: 30,
        messageDays: 365,
        moderationRecordMonths: 12,
        supportBotDays: 90,
        consentYears: 5,
        // The security log; later also enquiries and the price history.
        hostRecordYears: 2,
      },
    },
    { from: "2026-12-13", facts: { signRequestDays: 14 } },
  ],
  terms: [
    { from: "2026-10-24", facts: { cancellationPolicy: "annex-b-2026-10-30-rev2" } },
    { from: "2026-11-16", facts: { reviewOpensHours: 24, reviewWindowDays: 30 } },
    { from: "2026-11-20", facts: { cancellationPolicy: "annex-b-2026-10-30-rev3" } },
    // 72 hours here is moderation (10.9); reporting a problem came with 2026-12-18.
    { from: "2026-11-27", facts: { moderationDeadlineHours: 72 } },
    { from: "2026-12-18", facts: { cancellationPolicy: "annex-b-2026-12-18-rev4", guestProblemReportHours: 72, exceptionAnswerHours: 72 } },
  ],
  privacy: [
    { from: "2026-10-03", facts: { consentYears: 5 } },
    { from: "2026-11-16", facts: { messageDays: 365 } },
    { from: "2026-11-27", facts: { moderationDeadlineHours: 72, moderationRecordMonths: 12 } },
    { from: "2026-12-06", facts: { supportBotDays: 90 } },
    { from: "2026-12-15", facts: { recentSearchDays: 90 } },
    { from: "2026-12-20", facts: { appGuestNameDays: 30 } },
  ],
};

/** The facts of a published version. Numeric, so 1.10 comes after 1.9. */
export function importedFacts(document: LegalDocument, version: string): LegalFacts {
  const upTo = IMPORTED_FACTS[document].filter(({ from }) => from.localeCompare(version, "en", { numeric: true }) <= 0);
  return Object.assign({}, ...upTo.map(({ facts }) => facts));
}
