'use server';

import { headers } from 'next/headers';
import * as Sentry from '@sentry/nextjs';
import { getPool } from '@openbookings/db';
import { createReviewReport, type ModerationItem } from '@openbookings/db/reviews';
import { bookingMailUrls } from '@openbookings/mailing/booking-send';
import { sendReportReceipt } from '@openbookings/mailing/review-send';
import { REPORT_EXPLANATION_MIN, REPORTER_NAME_MAX, type ReportReason } from '@openbookings/pricing';
import { getServerSession } from '@/lib/auth';
import { checkRateLimit, getClientIP } from '@/lib/rateLimit';
import { TURNSTILE_ACTIONS, verifyTurnstile } from '@openbookings/turnstile/server';

/**
 * The public "Report this review" form (/p/[hotel_slug]/reviews/[reviewId]/report).
 * Anyone may report a published review or reply; nobody is identified by it.
 * Each report is a notice under the EU Digital Services Act (art. 16): a
 * reason (a review rule, or illegal content with an explanation), an
 * optional name, the
 * reporter's statement that it is accurate and complete, and where the item
 * is. In this order, each refusal before the next costs anything:
 *
 *   1. Turnstile (invisible): the token must be for this form.
 *   2. At most REPORTS_PER_HOUR reports per IP per hour (in memory, per instance).
 *   3. createReviewReport: the reason, the explanation, the statement, the
 *      email; one open report per reporter per item.
 *
 * A stored report is confirmed by email straight away (sendReportReceipt).
 * The email the receipt and the outcome go to: a signed-in reporter's
 * account address, read from the session here, never from the form; a
 * signed-out reporter's typed one, if they left one. Without either, nobody
 * is told anything.
 */

export type ReportReviewInput = {
  item: { kind: unknown; id: unknown };
  /** A review rule id, or "illegal". */
  rule: unknown;
  /** Optional; for illegal content, the explanation of why (required). */
  note: unknown;
  /** The good-faith statement, ticked. */
  goodFaith: unknown;
  /** Signed out: an address for the receipt and the outcome (optional). Ignored when signed in. */
  email: unknown;
  /** Their name, optional (DSA art. 16(2)(c)). */
  name?: unknown;
  turnstileToken: unknown;
};

/** `emailStored`: whether the receipt and the outcome will be emailed (the success screen says so only then). */
export type ReportReviewResult = { ok: true; emailStored: boolean } | { ok: false; message: string };

const REPORTS_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;

const MESSAGES = {
  verification: "We couldn't check that you're a person. Reload the page and try again.",
  rate_limited: "You've sent several reports in the last hour. Try again later.",
  not_found: "This review can't be reported. It may have been taken down or changed.",
  already_open: "You've already reported this. A person will check it.",
  invalid: 'Choose a reason, and keep your note under 1,000 characters.',
  explanation_required: `Explain why it's illegal, in at least ${REPORT_EXPLANATION_MIN} characters.`,
  good_faith_required: 'Confirm that your report is accurate and complete.',
  invalid_email: "That email address doesn't look right. Check it, or leave it empty.",
  invalid_name: `Keep your name under ${REPORTER_NAME_MAX} characters, or leave it empty.`,
} as const;

const fail = (key: keyof typeof MESSAGES): ReportReviewResult => ({ ok: false, message: MESSAGES[key] });

function parseItem(item: ReportReviewInput['item']): ModerationItem | null {
  if (typeof item !== 'object' || item === null) return null;
  const { kind, id } = item;
  return (kind === 'review' || kind === 'reply') && typeof id === 'string' ? { kind, id } : null;
}

export async function reportReviewPublic(input: ReportReviewInput): Promise<ReportReviewResult> {
  const ip = getClientIP(new Request('http://localhost', { headers: await headers() }));
  if (!(await verifyTurnstile(input?.turnstileToken, ip, TURNSTILE_ACTIONS.reviewReport))) return fail('verification');
  if (!checkRateLimit(`review-report:${ip}`, REPORTS_PER_HOUR, HOUR_MS).allowed) return fail('rate_limited');

  const item = parseItem(input.item);
  if (!item) return fail('not_found');
  // A session that can't be read is reported, and the report goes ahead without updates.
  const session = await getServerSession().catch((error: unknown) => {
    Sentry.captureException(error, { tags: { area: 'reviews', action: 'report-session' } });
    return null;
  });
  const userId = session?.user?.id ?? null;
  const typed = typeof input.email === 'string' ? input.email.trim() || null : null;
  const email = userId ? (session?.user?.email ?? null) : typed;

  try {
    const result = await createReviewReport(getPool(), {
      item,
      reporter: { kind: 'public', userId, email },
      rule: input.rule,
      note: input.note,
      goodFaith: input.goodFaith,
      name: input.name,
      siteUrl: bookingMailUrls().webUrl,
      now: new Date(),
    });
    if (!result.ok) return fail(result.error);
    // DSA art. 16(4): confirm receipt to the address the report keeps, if any.
    if (email !== null) {
      await sendReportReceipt(
        { to: email, propertyName: result.propertyName, itemKind: item.kind, reason: input.rule as ReportReason },
        { report: (error) => Sentry.captureException(error, { tags: { area: 'reviews', mail: 'report_receipt' } }) },
      );
    }
    return { ok: true, emailStored: email !== null };
  } catch (error) {
    Sentry.captureException(error, { tags: { area: 'reviews', action: 'report' } });
    return { ok: false, message: 'Something went wrong. Try again in a moment.' };
  }
}
