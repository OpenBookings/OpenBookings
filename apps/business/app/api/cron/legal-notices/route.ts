import { NextResponse } from "next/server";
import { getSystemPool } from "@openbookings/db";
import { sendNotices } from "@openbookings/legal/admin";
import { bearerAuthorized } from "@openbookings/messaging/cron-auth";
import { legalNoticeMailer } from "@/lib/mailing/legal-notice";

export const dynamic = "force-dynamic";

/**
 * Sends the emails about announced, postponed and withdrawn legal texts that
 * the admin console queued (packages/legal/src/admin/notices.ts). A 500 means
 * some were given up on: the admin console lists them.
 *
 * Run every 5 minutes by any scheduler that can send a POST with the header
 * `Authorization: Bearer $CRON_SECRET` (all jobs and their schedules:
 * apps/docs/content/docs/self-hosted/how-to/schedule-the-background-jobs.mdx).
 */
export async function POST(request: Request) {
  if (!bearerAuthorized(request, process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const result = await sendNotices(getSystemPool(), legalNoticeMailer());
  return NextResponse.json({ ok: result.failed === 0, ...result }, { status: result.failed === 0 ? 200 : 500 });
}
