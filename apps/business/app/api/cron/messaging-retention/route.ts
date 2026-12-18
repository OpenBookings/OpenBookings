import { messagingRoutes } from "@/lib/messaging";

export const dynamic = "force-dynamic";

/**
 * Message retention (handler logic lives in @openbookings/messaging).
 *
 * Run daily at 03:00 by any scheduler that can send a POST with the header
 * `Authorization: Bearer $CRON_SECRET` (all jobs and their schedules:
 * apps/docs/content/docs/self-hosted/how-to/schedule-the-background-jobs.mdx).
 * By hand:
 *
 *   curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" \
 *     https://<business-app-url>/api/cron/messaging-retention
 */
export const POST = messagingRoutes.runRetention;
