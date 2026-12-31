import { NextResponse } from "next/server";
import { CONSENT_RETENTION_YEARS, systemQuery } from "@openbookings/db";
import { bearerAuthorized } from "@openbookings/messaging/cron-auth";

export const dynamic = "force-dynamic";

/**
 * Consent-record retention. The Privacy Policy keeps consent records (the
 * cookie choices in `consent_log`) for 5 years as proof of the choice made;
 * after that they are deleted, here. The table is append-only otherwise: rows
 * are never updated except to null `user_id` on account deletion, and they
 * outlive the account as evidence until this job removes them.
 *
 * It only ever deletes from `consent_log`, by `created_at`. Keep it that way.
 *
 * Run daily at 04:00 by any scheduler that can send a POST with the header
 * `Authorization: Bearer $CRON_SECRET` (all jobs and their schedules:
 * apps/docs/content/docs/self-hosted/how-to/schedule-the-background-jobs.mdx).
 * By hand:
 *
 *   curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" \
 *     https://<business-app-url>/api/cron/consent-retention
 */

export async function POST(request: Request) {
  // Constant-time: `!==` would leak the secret's prefix through response timing.
  if (!bearerAuthorized(request, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const deleted = await systemQuery<{ id: string }>(
    `DELETE FROM consent_log
     WHERE created_at < NOW() - make_interval(years => $1)
     RETURNING id`,
    [CONSENT_RETENTION_YEARS],
  );

  return NextResponse.json({ ok: true, deletedConsentRecords: deleted.length, retentionYears: CONSENT_RETENTION_YEARS });
}
