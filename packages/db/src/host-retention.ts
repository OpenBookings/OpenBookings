import { systemQuery } from "./index";

/**
 * How long we keep what the business console stores about the people who use
 * it. The Privacy notice for hosts (apps/business/content/legal/host-privacy)
 * states these numbers literally; apps/business/lib/legal/host-privacy.test.ts
 * checks them against these constants.
 *
 * Run daily by apps/business, POST /api/cron/host-retention.
 */

/**
 * Team invitations are deleted this many days after they were accepted,
 * declined or withdrawn (`status_changed_at`, migration 0070), or after they
 * expired unanswered. The member row and the `member.invitation-accepted`
 * entry in the security log keep who joined, and when.
 */
export const INVITATION_RETENTION_DAYS = 30;

/** The security log: the audit_log actions in SECURITY_LOG_ACTIONS. */
export const SECURITY_LOG_RETENTION_YEARS = 2;

/**
 * The audit_log actions that make up the security log, as LIKE patterns:
 * sign-ins with IP address and browser and wrong second-factor codes
 * (`auth.*`), team changes (`member.*`), payout account changes (`payout.*`),
 * changes to security settings (`security.*`: passkey resets, new backup
 * codes, the team's passkey setting) and opened guest details
 * (`booking.glass-broken`).
 *
 * Everything else stays, apart from the enquiry notes below: the agreement
 * evidence (`org.provisioned`, `rates.inclusive-confirmed`, and the old
 * wizard's acceptance clicks archived at completion as
 * `onboarding.scratchpad-archived`, kept with the acceptance), booking money
 * (`payment.*`) and the admin console's own trail (`admin.*`).
 *
 * New-device detection (packages/auth/src/host.ts) looks for an earlier
 * `auth.sign-in` from the same browser, so a browser not used for 2 years
 * counts as new again and its next sign-in sends an alert.
 */
export const SECURITY_LOG_ACTIONS = ["auth.%", "member.%", "payout.%", "security.%", "booking.glass-broken"] as const;

/**
 * The note that a hotel below the room minimum asked to hear from us
 * (sendSmallHotelEnquiry in the onboarding actions): the host, the number of
 * rooms and the city. The conversation itself is a support ticket, kept as
 * support conversations are.
 */
export const SMALL_HOTEL_ENQUIRY_ACTION = "onboarding.small-hotel-enquiry";

/** The audit_log actions kept ENQUIRY_NOTE_RETENTION_YEARS after they were written. */
export const ENQUIRY_NOTE_ACTIONS = [SMALL_HOTEL_ENQUIRY_ACTION] as const;
export const ENQUIRY_NOTE_RETENTION_YEARS = 2;

/**
 * The price history (price_changes, 0080): who changed which price, and what
 * it was before. Kept as long as the security log, which answers the same
 * question for the rest of the console.
 */
export const PRICE_HISTORY_RETENTION_YEARS = 2;

type Query = <T>(text: string, values?: unknown[]) => Promise<T[]>;

/**
 * Delete what the notice says is gone by now:
 *
 *  - sign-in sessions that have expired (24 hours without use; the rows hold
 *    the IP address and browser);
 *  - team invitations INVITATION_RETENTION_DAYS after they were answered or
 *    expired (their property choices go with them, ON DELETE CASCADE);
 *  - security-log rows older than SECURITY_LOG_RETENTION_YEARS;
 *  - enquiry notes older than ENQUIRY_NOTE_RETENTION_YEARS;
 *  - price changes older than PRICE_HISTORY_RETENTION_YEARS.
 */
export async function purgeHostAccountData(
  deps: { query?: Query } = {},
): Promise<{ sessions: number; invitations: number; securityLog: number; enquiryNotes: number; priceChanges: number }> {
  const run: Query = deps.query ?? systemQuery;
  const sessions = await run<{ id: string }>(
    `DELETE FROM "session" WHERE "expiresAt" < now() RETURNING id`,
  );
  const invitations = await run<{ id: string }>(
    `DELETE FROM "invitation"
      WHERE CASE WHEN status = 'pending' THEN "expiresAt"
                 ELSE COALESCE(status_changed_at, "expiresAt") END
            < now() - make_interval(days => $1)
      RETURNING id`,
    [INVITATION_RETENTION_DAYS],
  );
  const securityLog = await run<{ id: string }>(
    `DELETE FROM audit_log
      WHERE created_at < now() - make_interval(years => $1)
        AND action LIKE ANY($2::text[])
      RETURNING id`,
    [SECURITY_LOG_RETENTION_YEARS, [...SECURITY_LOG_ACTIONS]],
  );
  const enquiryNotes = await run<{ id: string }>(
    `DELETE FROM audit_log
      WHERE created_at < now() - make_interval(years => $1)
        AND action = ANY($2::text[])
      RETURNING id`,
    [ENQUIRY_NOTE_RETENTION_YEARS, [...ENQUIRY_NOTE_ACTIONS]],
  );
  const priceChanges = await run<{ id: string }>(
    `DELETE FROM price_changes WHERE created_at < now() - make_interval(years => $1) RETURNING id`,
    [PRICE_HISTORY_RETENTION_YEARS],
  );
  return {
    sessions: sessions.length,
    invitations: invitations.length,
    securityLog: securityLog.length,
    enquiryNotes: enquiryNotes.length,
    priceChanges: priceChanges.length,
  };
}
