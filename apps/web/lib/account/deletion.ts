import { APIError } from "better-auth";
import { withSystemTransaction } from "@openbookings/db";
import { tombstoneEmail } from "@openbookings/db/deleted-users";
import { forgetSuppressedEmail } from "@openbookings/db/email-suppressions";
import { anonymizeGuestReviews } from "@openbookings/db/reviews";
import { REDACTED_MESSAGE_BODY } from "@openbookings/messaging/redaction";

type Run = (sql: string, values: unknown[]) => Promise<unknown[]>;

/**
 * Account deletion, as Better Auth's `beforeDelete` (wired in lib/auth.ts).
 *
 * What goes: the user row, and with it (FK cascades) sessions, sign-in
 * accounts, passkeys and guest_profile. What stays: booking records, for
 * seven years (privacy policy §4, Dutch tax law), and the threads a guest
 * wrote in. They can't keep pointing at a deleted row (their foreign keys are
 * ON DELETE RESTRICT, 0065), so they move to a tombstone: a row of its own
 * with `deleted_at` set, no name, a `deleted+<id>@invalid` address and no way
 * to sign in. It has a new id, so nothing that knew the old one (analytics,
 * logs) leads to these records, and the guest's address is free for a new
 * account. Each deleted guest gets their own tombstone, so a host still sees
 * that two stays were the same (former) guest.
 *
 * The guest's messages stay in the thread as the host's record that a
 * conversation happened, but unlinked from the guest AND with their text
 * replaced: free text routinely holds names, phone numbers and travel plans,
 * so unlinking the sender alone is not anonymisation. (The host's own replies
 * are left to the retention sweep.) Reviews stay too, since they describe a
 * real stay, but as "Former guest": no name, no country, no link to the
 * account. Their reports about reviews stay without the account or its email.
 *
 * All of it, including deleting the user row, runs in ONE transaction
 * (deleteGuestAccount): either the account is gone and everything above is
 * done, or nothing changed. Better Auth's own delete that follows then finds
 * no row left and only clears the cookies.
 */

/** A paid stay whose checkout day hasn't passed. Cancelled and unpaid (pending) bookings don't count. */
export const UPCOMING_STAY_SQL = `
  SELECT id FROM bookings
  WHERE user_id = $1 AND status IN ('confirmed', 'checked_in') AND check_out_date >= $2::date
  LIMIT 1
`;

/** Throws while the guest has a stay to come: deleting would orphan a booking a host is still expecting. */
export async function assertCanDeleteAccount(userId: string, run: Run, today: string): Promise<void> {
  const rows = await run(UPCOMING_STAY_SQL, [userId, today]);
  if (rows.length > 0) {
    throw new APIError("CONFLICT", {
      code: "UPCOMING_STAY",
      message:
        "You have a stay that hasn't ended yet. You can delete your account after it ends, or once it's cancelled.",
    });
  }
}

/** Removes the links to the user from rows that outlive the account. */
export async function anonymizeGuestData(userId: string, run: Run): Promise<void> {
  // Proof of consent is kept as evidence, without the person (0017).
  await run(`UPDATE consent_log SET user_id = NULL WHERE user_id = $1`, [userId]);
  // The same anonymisation the retention sweep applies: unlink AND redact. The
  // sweep only skips rows whose body already equals the placeholder, so these
  // are correctly treated as done.
  await run(
    `UPDATE messages SET sender_id = NULL, body = $2 WHERE sender_id = $1 AND sender_role = 'guest'`,
    [userId, REDACTED_MESSAGE_BODY],
  );
  await run(`UPDATE message_threads SET status = 'closed', updated_at = now() WHERE guest_id = $1`, [userId]);
  await anonymizeGuestReviews({ query: async (sql, values) => ({ rows: await run(sql, values ?? []) }) }, userId);
  // Their reports about reviews stay (until the moderation purge) without the
  // account, or the email and name snapshot it left: no outcome email goes to a deleted account.
  await run(`UPDATE review_reports SET reporter_user_id = NULL, reporter_email = NULL, reporter_name = NULL WHERE reporter_user_id = $1`, [
    userId,
  ]);
}

/** Records a deleted guest leaves behind that must be kept: they move to a tombstone. */
export const KEPT_RECORDS_SQL = `
  SELECT EXISTS (SELECT 1 FROM bookings WHERE user_id = $1)
      OR EXISTS (SELECT 1 FROM booking_intents WHERE user_id = $1)
      OR EXISTS (SELECT 1 FROM message_threads WHERE guest_id = $1) AS kept
`;

/**
 * Deletes a guest's account: the checks, the anonymisation, moving kept
 * records to a tombstone, and the user row itself. `run` must be ONE
 * transaction (see lib/auth.ts); a throw anywhere leaves the account as it was.
 * Returns the tombstone's id, or null when nothing had to be kept.
 */
export async function deleteGuestAccount(userId: string, run: Run, today: string): Promise<{ tombstoneId: string | null }> {
  // Locks the row, so a booking being created at the same time waits for this
  // transaction (and then fails on its foreign key) instead of slipping past.
  const user = (await run(`SELECT email FROM "user" WHERE id = $1 FOR UPDATE`, [userId]))[0] as { email: string } | undefined;
  if (!user) return { tombstoneId: null };

  await assertCanDeleteAccount(userId, run, today);
  await anonymizeGuestData(userId, run);

  const { kept } = (await run(KEPT_RECORDS_SQL, [userId]))[0] as { kept: boolean };
  let tombstoneId: string | null = null;
  // A review link already in their inbox would otherwise still open a form
  // for a stay that is no longer theirs.
  await run(`DELETE FROM review_tokens WHERE booking_id IN (SELECT id FROM bookings WHERE user_id = $1)`, [userId]);
  if (kept) {
    tombstoneId = `deleted-${crypto.randomUUID()}`;
    // first_name and last_name are written (empty) so the 0059 trigger sets name = ''.
    await run(
      `INSERT INTO "user" (id, name, first_name, last_name, email, "emailVerified", account_type, deleted_at)
       VALUES ($1, '', '', '', $2, false, 'private'::account_type, now())`,
      [tombstoneId, tombstoneEmail(tombstoneId)],
    );
    await run(`UPDATE bookings SET user_id = $2 WHERE user_id = $1`, [userId, tombstoneId]);
    await run(`UPDATE booking_intents SET user_id = $2 WHERE user_id = $1`, [userId, tombstoneId]);
    await run(`UPDATE message_threads SET guest_id = $2 WHERE guest_id = $1`, [userId, tombstoneId]);
    // Who cancelled or was refunded: still "the guest", now the tombstone.
    await run(`UPDATE booking_events SET actor_id = $2 WHERE actor_kind = 'guest' AND actor_id = $1`, [userId, tombstoneId]);
    await run(`UPDATE refunds SET created_by = $2 WHERE created_by = $1`, [userId, tombstoneId]);
  }

  // Unused sign-in and change-email links still name the address (a JSON
  // value). A literal substring test: in LIKE, the `_` or `%` an address may
  // hold would match other people's links too.
  await run(`DELETE FROM verification WHERE strpos(value, to_json($1::text)::text) > 0`, [user.email]);
  // Our note that email to the address didn't arrive (0081). Lettermint keeps its own.
  await forgetSuppressedEmail(user.email, run);
  // Sessions, sign-in accounts, passkeys, guest_profile, likes and support contact go with it (CASCADE).
  await run(`DELETE FROM "user" WHERE id = $1`, [userId]);
  return { tombstoneId };
}

/**
 * Better Auth's `beforeDelete` for the guest app (lib/auth.ts): the whole
 * deletion in one transaction, at the moment the emailed link is opened, so a
 * stay booked after the request still blocks it.
 */
export async function beforeDeleteGuest(userId: string): Promise<void> {
  await withSystemTransaction((client) =>
    deleteGuestAccount(userId, async (sql, values) => (await client.query(sql, values)).rows, todayInEurope()),
  );
}

/** The guest's calendar day. EU-only, so Amsterdam time stands in for every property. */
export function todayInEurope(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam" }).format(now);
}
