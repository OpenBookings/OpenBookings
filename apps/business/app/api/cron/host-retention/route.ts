import { NextResponse } from "next/server";
import { getSystemPool, purgeHostAccountData } from "@openbookings/db";
import { clearNoticeAddresses } from "@openbookings/legal/admin";
import { bearerAuthorized } from "@openbookings/messaging/cron-auth";
import { closeStaleSupportDrafts } from "@/lib/support/server/drafts";

export const dynamic = "force-dynamic";

/**
 * Host-account retention, as the Privacy notice for hosts states it: expired
 * sign-in sessions, team invitations 30 days after they were answered or
 * expired, the security log after 2 years, the note that a small hotel asked to
 * hear from us 2 years after it asked, and price changes after 2 years. It also
 * takes the address out of emails about our legal texts, guests' included, 90
 * days after they went out. The periods and the actions
 * that count as the security log live in packages/db/src/host-retention.ts.
 *
 * It also closes support conversations made for a first message that was
 * never sent (lib/support/server/drafts.ts). When Chatwoot refuses to close
 * one, the run answers 500 so the scheduler shows it failed; the draft is
 * tried again the next night.
 *
 * It never deletes agreement evidence (org_consent, the `org.provisioned` and
 * `rates.inclusive-confirmed` audit rows) or the billing tables.
 *
 * Run daily at 04:15 by any scheduler that can send a POST with the header
 * `Authorization: Bearer $CRON_SECRET` (all jobs and their schedules:
 * apps/docs/content/docs/self-hosted/how-to/schedule-the-background-jobs.mdx).
 * By hand:
 *
 *   curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" \
 *     https://<business-app-url>/api/cron/host-retention
 */
export async function POST(request: Request) {
  // Constant-time: `!==` would leak the secret's prefix through response timing.
  if (!bearerAuthorized(request, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const deleted = await purgeHostAccountData();
  const legalNoticeAddresses = await clearNoticeAddresses(getSystemPool());
  const drafts = await closeStaleSupportDrafts();
  return NextResponse.json(
    { ok: drafts.failed === 0, deleted: { ...deleted, legalNoticeAddresses, supportDrafts: drafts.closed }, supportDraftsFailed: drafts.failed },
    { status: drafts.failed === 0 ? 200 : 500 },
  );
}
