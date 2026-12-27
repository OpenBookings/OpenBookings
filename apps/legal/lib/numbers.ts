import type { LegalSlug } from "@openbookings/site-config/legal";

/**
 * The numbers in the texts that the apps also work with, and the documents
 * that state them. The editor asks for each; scripts/check-numbers.ts compares
 * them with the code.
 */
export const LEGAL_NUMBERS = {
  commissionPercent: { label: "Commission percent", documents: ["host-agreement"] },
  commissionNoticeDays: { label: "Commission notice days", documents: ["host-agreement"] },
  terminationNoticeDays: { label: "Termination notice days", documents: ["host-agreement"] },
  freeCancellationFlexHours: { label: "Free cancellation Flex hours", documents: ["terms", "host-agreement"] },
  freeCancellationStandardDays: { label: "Free cancellation Standard days", documents: ["host-agreement"] },
  hostRefundReviewDays: { label: "Host refund review days", documents: ["host-agreement"] },
  guestProblemReportHours: { label: "Guest problem report hours", documents: ["terms", "host-agreement"] },
  exceptionAnswerHours: { label: "Exception answer hours", documents: ["terms", "host-agreement"] },
  nonRefundableAdvicePercent: { label: "Non-refundable advice percent", documents: ["host-agreement"] },
  reviewOpensHours: { label: "Review opens hours", documents: ["terms", "host-agreement"] },
  reviewWindowDays: { label: "Review window days", documents: ["terms", "host-agreement"] },
  moderationDeadlineHours: { label: "Moderation deadline hours", documents: ["terms", "privacy", "host-agreement"] },
  moderationRecordMonths: { label: "Moderation record months", documents: ["privacy", "host-privacy"] },
  consentYears: { label: "Consent years", documents: ["privacy", "host-privacy"] },
  messageDays: { label: "Message days", documents: ["privacy", "host-privacy"] },
  appGuestNameDays: { label: "App guest name days", documents: ["privacy"] },
  hostSessionHours: { label: "Host session hours", documents: ["host-privacy"] },
  invitationDays: { label: "Invitation days", documents: ["host-privacy"] },
  invitationKeptDays: { label: "Invitation kept days", documents: ["host-privacy"] },
  signRequestDays: { label: "Sign request days", documents: ["host-agreement", "host-privacy"] },
  recentSearchDays: { label: "Recent search days", documents: ["privacy"] },
  hostRecordYears: { label: "Host record years", documents: ["host-privacy"] },
  supportBotDays: { label: "Support bot days", documents: ["privacy", "host-privacy"] },
} as const satisfies Record<string, { label: string; documents: readonly LegalSlug[] }>;

/** Why this text and these numbers don't belong together. Empty when they do. */
export function numberProblems(slug: LegalSlug, text: string, numbers: Record<string, number>): string[] {
  return Object.entries(LEGAL_NUMBERS).flatMap(([key, { label, documents }]) => {
    if (!(documents as readonly LegalSlug[]).includes(slug)) return [];
    const value = numbers[key];
    if (value === undefined) return [`${label} is missing`];
    const whole = new RegExp(`(?<!\\d|\\d[.,])${String(value).replace(".", "\\.")}(?!\\d|[.,]\\d)`);
    return whole.test(text) ? [] : [`${label}: ${value} is not in the text`];
  });
}

type EditorNode = { type?: string; text?: string; children?: EditorNode[] };

/** The words of an editor document, one line per block. */
export function textOf(content: unknown): string {
  const lines: string[] = [];
  let line = "";
  const walk = (node: EditorNode) => {
    if (node.text) line += node.text;
    if (!node.children) return;
    const isBlock = node.type !== "link" && node.type !== "autolink";
    if (isBlock && line) lines.push(line), (line = "");
    node.children.forEach(walk);
    if (isBlock && line) lines.push(line), (line = "");
  };
  const root = (content as { root?: EditorNode } | null)?.root;
  if (root) walk(root);
  return lines.join("\n");
}
