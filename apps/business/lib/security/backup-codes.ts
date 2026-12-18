import { getPool, type Queryable } from "@openbookings/db";
import { generateBackupCodes, hashBackupCode } from "@openbookings/auth/backup-codes";
import { MAX_FACTOR_FAILURES } from "@openbookings/auth/step-up-hooks";

const defaultDb = (): Queryable => getPool();

/**
 * Replace the host's codes with a fresh set and return the plain codes, the
 * only time they exist. Delete and insert are one statement, so there is
 * never a moment with no codes or with two sets.
 */
export async function replaceBackupCodes(userId: string, db: Queryable = defaultDb()): Promise<string[]> {
  const codes = generateBackupCodes();
  await db.query(
    `WITH removed AS (DELETE FROM host_backup_codes WHERE user_id = $1)
     INSERT INTO host_backup_codes (user_id, code_hash)
     SELECT $1, unnest($2::text[])`,
    [userId, codes.map(hashBackupCode)],
  );
  return codes;
}

export async function unusedBackupCodeCount(userId: string, db: Queryable = defaultDb()): Promise<number> {
  const { rows } = await db.query(
    `SELECT count(*)::text AS n FROM host_backup_codes WHERE user_id = $1 AND used_at IS NULL`,
    [userId],
  );
  return Number((rows[0] as { n: string } | undefined)?.n ?? 0);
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

/**
 * Confirm a signed-in session with a backup code. Shares the lockout of the
 * other factors (`auth.factor-failed` rows, 15 minutes). The count is read
 * before the write, so parallel wrong tries can land a few rows past the
 * limit: it bounds online guessing, it isn't exact.
 */
export async function verifyBackupCodeForSession(
  session: { userId: string; sessionId: string },
  code: string,
  db: Queryable = defaultDb(),
): Promise<{ ok: true } | { ok: false; reason: "wrong" | "locked" }> {
  const { rows } = await db.query(
    `SELECT count(*)::text AS n FROM audit_log
     WHERE action = 'auth.factor-failed' AND actor_user_id = $1
       AND created_at > NOW() - INTERVAL '15 minutes'`,
    [session.userId],
  );
  if (Number((rows[0] as { n: string } | undefined)?.n ?? 0) >= MAX_FACTOR_FAILURES) {
    return { ok: false, reason: "locked" };
  }

  if (!(await consumeBackupCode(session.userId, code, db))) {
    await db.query(`INSERT INTO audit_log (action, actor_user_id) VALUES ('auth.factor-failed', $1)`, [session.userId]);
    return { ok: false, reason: "wrong" };
  }

  await db.query(`UPDATE session SET "lastVerifiedAt" = now(), "lastFactorVerifiedAt" = now() WHERE id = $1`, [
    session.sessionId,
  ]);
  await db.query(`INSERT INTO audit_log (action, actor_user_id) VALUES ('auth.backup-code-used', $1)`, [session.userId]);
  return { ok: true };
}
