import { getSystemPool, type Queryable } from "@openbookings/db";
import { generateBackupCodes, hashBackupCode } from "@openbookings/auth/backup-codes";
import { MAX_FACTOR_FAILURES } from "@openbookings/auth/step-up-hooks";

const defaultDb = (): Queryable => getSystemPool();

/** A new set has not been saved yet: "I've saved these codes" applies to one set. */
async function markCodesUnsaved(userId: string, db: Queryable): Promise<void> {
  await db.query(`UPDATE "user" SET backup_codes_saved_at = NULL WHERE id = $1`, [userId]);
}

/**
 * Take the per-user lock that every change to a user's set of codes holds
 * until its transaction ends: a first issue, a replacement, a reset (the
 * actions take it before their checks, so a writer queued behind a reset
 * reads the reset). Without it two overlapping replacements leave twenty
 * valid codes (the second DELETE cannot see the first's uncommitted INSERT),
 * and a reset racing a replacement leaves the new set behind. FOR NO KEY
 * UPDATE: it queues code writers without blocking the KEY SHARE locks that
 * inserting a session (a foreign key to the user) takes. Taking it again in
 * the same transaction is free. Only meaningful inside a transaction.
 */
export async function lockBackupCodes(userId: string, db: Queryable): Promise<void> {
  await db.query(`SELECT 1 FROM "user" WHERE id = $1 FOR NO KEY UPDATE`, [userId]);
}

/**
 * Replace the host's codes with a fresh set and return the plain codes, the
 * only time they exist. Run inside a transaction: it takes the user's lock
 * (lockBackupCodes) first, so overlapping replacements queue and the last
 * one's DELETE sees the earlier one's codes. Delete and insert are one
 * statement, so there is never a moment with no codes or with two sets. The
 * new set counts as saved only once the host says so (markBackupCodesSaved).
 */
export async function replaceBackupCodes(userId: string, db: Queryable): Promise<string[]> {
  await lockBackupCodes(userId, db);
  const codes = generateBackupCodes();
  await db.query(
    `WITH removed AS (DELETE FROM host_backup_codes WHERE user_id = $1)
     INSERT INTO host_backup_codes (user_id, code_hash)
     SELECT $1, unnest($2::text[])`,
    [userId, codes.map(hashBackupCode)],
  );
  await markCodesUnsaved(userId, db);
  return codes;
}

/**
 * The first set: written only if the user has no codes at all (used ones
 * count), else null. One conditional INSERT, behind the user's lock
 * (lockBackupCodes), so of two parallel first issues exactly one wins and
 * nobody sees a set that was replaced a moment later. Use inside a
 * transaction for the lock to hold.
 */
export async function insertFirstBackupCodes(userId: string, db: Queryable): Promise<string[] | null> {
  await lockBackupCodes(userId, db);
  const codes = generateBackupCodes();
  const { rows } = await db.query(
    `INSERT INTO host_backup_codes (user_id, code_hash)
     SELECT $1, unnest($2::text[])
     WHERE NOT EXISTS (SELECT 1 FROM host_backup_codes WHERE user_id = $1)
     RETURNING id`,
    [userId, codes.map(hashBackupCode)],
  );
  if (rows.length === 0) return null;
  await markCodesUnsaved(userId, db);
  return codes;
}

/**
 * The host ticked "I've saved these codes" for the set that held `shownCode`
 * (one of the codes on their screen): record it, if that set is still the
 * current one (the code is in host_backup_codes, used or not) and has unused
 * codes. A tab still showing a set that another tab replaced gets "stale", so
 * the new set is never marked saved by someone who never saw it. "no-codes":
 * the host has no codes, or none of the current set unused.
 */
export async function markBackupCodesSaved(
  userId: string,
  shownCode: string,
  db: Queryable = defaultDb(),
): Promise<"saved" | "stale" | "no-codes"> {
  const hash = hashBackupCode(shownCode);
  const { rows } = await db.query(
    `UPDATE "user" SET backup_codes_saved_at = now()
     WHERE id = $1
       AND EXISTS (SELECT 1 FROM host_backup_codes WHERE user_id = $1 AND code_hash = $2)
       AND EXISTS (SELECT 1 FROM host_backup_codes WHERE user_id = $1 AND used_at IS NULL)
     RETURNING id`,
    [userId, hash],
  );
  if (rows.length > 0) return "saved";
  // Why not: the set on screen was replaced, or there is nothing unused to have saved.
  const { rows: why } = await db.query(
    `SELECT EXISTS (SELECT 1 FROM host_backup_codes WHERE user_id = $1) AS any,
            EXISTS (SELECT 1 FROM host_backup_codes WHERE user_id = $1 AND code_hash = $2) AS current`,
    [userId, hash],
  );
  const { any, current } = why[0] as { any: boolean; current: boolean };
  return any && !current ? "stale" : "no-codes";
}

export async function unusedBackupCodeCount(userId: string, db: Queryable = defaultDb()): Promise<number> {
  const { rows } = await db.query(
    `SELECT count(*)::text AS n FROM host_backup_codes WHERE user_id = $1 AND used_at IS NULL`,
    [userId],
  );
  return Number((rows[0] as { n: string } | undefined)?.n ?? 0);
}

export type BackupCodeStatus = {
  /** Codes of the current set not used yet. */
  unused: number;
  /** Codes in the current set, used or not; 0 when the host never had any. */
  total: number;
  /** When the current set was made (ISO), or null. */
  madeAt: string | null;
  /** When "I've saved these codes" was ticked for the current set (ISO), or null. */
  savedAt: string | null;
};

/** What the Security page shows about the host's codes. One statement. */
export async function backupCodeStatus(userId: string, db: Queryable = defaultDb()): Promise<BackupCodeStatus> {
  const { rows } = await db.query(
    `SELECT (SELECT count(*) FROM host_backup_codes c WHERE c.user_id = u.id AND c.used_at IS NULL)::int AS unused,
            (SELECT count(*) FROM host_backup_codes c WHERE c.user_id = u.id)::int AS total,
            to_json((SELECT max(c.created_at) FROM host_backup_codes c WHERE c.user_id = u.id)) #>> '{}' AS made_at,
            to_json(u.backup_codes_saved_at) #>> '{}' AS saved_at
       FROM "user" u
      WHERE u.id = $1`,
    [userId],
  );
  const row = rows[0] as { unused: number; total: number; made_at: string | null; saved_at: string | null } | undefined;
  return {
    unused: row?.unused ?? 0,
    total: row?.total ?? 0,
    madeAt: row?.made_at ?? null,
    savedAt: row?.saved_at ?? null,
  };
}

/** Single use: the UPDATE only matches an unused row, so of two parallel tries one gets a row back. */
export async function consumeBackupCode(userId: string, code: string, db: Queryable = defaultDb()): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE host_backup_codes SET used_at = now()
     WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL
     RETURNING id`,
    [userId, hashBackupCode(code)],
  );
  return rows.length > 0;
}

/** Runs `fn` in one transaction (withTransaction in the app, a savepoint in tests). */
export type Transact = <T>(fn: (db: Queryable) => Promise<T>) => Promise<T>;

/** Thrown inside the success transaction to roll the consume back. */
class SessionNotStamped extends Error {}

/**
 * Confirm a signed-in session with a backup code. Shares the lockout of the
 * other factors (`auth.factor-failed` rows, 15 minutes). The count is read
 * before the write, so parallel wrong tries can land a few rows past the
 * limit: it bounds online guessing, it isn't exact.
 *
 * A right code is consumed, the session stamped and `auth.backup-code-used`
 * written in ONE transaction (`transact`): if the stamp finds no session to
 * stamp (signed out meanwhile, or an impersonation session) nothing is kept
 * and the code still works. A wrong try's `auth.factor-failed` row is written
 * on `db`, outside it, so it survives for the lockout.
 */
export async function verifyBackupCodeForSession(
  session: { userId: string; sessionId: string },
  code: string,
  db: Queryable,
  transact: Transact,
): Promise<{ ok: true } | { ok: false; reason: "wrong" | "locked" | "signed-out" }> {
  const { rows } = await db.query(
    `SELECT count(*)::text AS n FROM audit_log
     WHERE action = 'auth.factor-failed' AND actor_user_id = $1
       AND created_at > NOW() - INTERVAL '15 minutes'`,
    [session.userId],
  );
  if (Number((rows[0] as { n: string } | undefined)?.n ?? 0) >= MAX_FACTOR_FAILURES) {
    return { ok: false, reason: "locked" };
  }

  let outcome: "ok" | "wrong";
  try {
    outcome = await transact(async (tx) => {
      if (!(await consumeBackupCode(session.userId, code, tx))) return "wrong";
      const { rows: stamped } = await tx.query(
        `UPDATE session SET "lastVerifiedAt" = now(), "lastFactorVerifiedAt" = now()
          WHERE id = $1 AND "userId" = $2 AND "impersonatedBy" IS NULL
          RETURNING id`,
        [session.sessionId, session.userId],
      );
      if (stamped.length === 0) throw new SessionNotStamped();
      await tx.query(`INSERT INTO audit_log (action, actor_user_id) VALUES ('auth.backup-code-used', $1)`, [
        session.userId,
      ]);
      return "ok";
    });
  } catch (error) {
    if (error instanceof SessionNotStamped) return { ok: false, reason: "signed-out" };
    throw error;
  }

  if (outcome === "wrong") {
    await db.query(`INSERT INTO audit_log (action, actor_user_id) VALUES ('auth.factor-failed', $1)`, [session.userId]);
    return { ok: false, reason: "wrong" };
  }
  return { ok: true };
}
