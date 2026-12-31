import { NextResponse } from "next/server";
import { systemQuery } from "@openbookings/db";
import { bearerAuthorized } from "@openbookings/messaging/cron-auth";
import { deleteExpiredSignRequests } from "@/lib/onboarding/sign-requests";
import { signRequestDeps } from "@/lib/onboarding/sign-request-deps";

export const dynamic = "force-dynamic";

/**
 * Guest-PII retention (task 15). Redacts guest-authored free text on
 * bookings that ended long ago — booking financials stay untouched (DAC7
 * needs them), but notes and cancellation reasons are contact-detail-shaped
 * PII with no retention justification.
 *
 * It also deletes expired requests to accept the Host Agreement on a host's
 * behalf (`host_agreement_sign_requests`, lib/onboarding/sign-requests.ts).
 *
 * Otherwise it only updates two columns of `bookings`. It never reads or writes the
 * billing tables (`billing_profiles`, `commission_entries`, `invoices`,
 * `invoice_sequences`, `invoice_runs`): those are fiscal records, kept 7 years
 * as a legal obligation and left out of every deletion run. Keep it that way.
 *
 * Run daily at 03:30 by any scheduler that can send a POST with the header
 * `Authorization: Bearer $CRON_SECRET` (all jobs and their schedules:
 * apps/docs/content/docs/self-hosted/how-to/schedule-the-background-jobs.mdx).
 * By hand:
 *
 *   curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" \
 *     https://<business-app-url>/api/cron/pii-retention
 */
const RETENTION_MONTHS = Number(process.env.PII_RETENTION_MONTHS ?? 18);

export async function POST(request: Request) {
  // Constant-time: `!==` would leak the secret's prefix through response timing.
  if (!bearerAuthorized(request, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const redacted = await systemQuery<{ id: string }>(
    `UPDATE bookings
     SET guest_notes = NULL,
         cancellation_reason = NULL,
         updated_at = NOW()
     WHERE check_out_date < NOW() - ($1 || ' months')::interval
       AND (guest_notes IS NOT NULL OR cancellation_reason IS NOT NULL)
     RETURNING id`,
    [String(RETENTION_MONTHS)],
  );

  // Requests to accept the Host Agreement on a host's behalf hold the
  // signer's name, role and email; they go once expired (SIGN_REQUEST_TTL_DAYS).
  const expiredSignRequests = await deleteExpiredSignRequests(signRequestDeps().db);

  return NextResponse.json({ ok: true, redactedBookings: redacted.length, expiredSignRequests });
}
