import { getAuthPool, type Queryable } from "@openbookings/db";
import { isFactorStepUpFresh } from "@openbookings/auth/shared";

export type FactorCheck = { ok: true } | { ok: false; code: "STEP_UP_REQUIRED" | "PASSKEY_FIRST" };

/**
 * Whether this session has verified a passkey, authenticator code or backup
 * code in the last 15 minutes: the bar for the security actions. Read from the
 * session row, never the cookie: Better Auth caches the session in a cookie
 * for 60 s, so a factor check that just stamped the row would not show yet.
 *
 * `PASSKEY_FIRST`: the user has no passkey and no authenticator, so there is
 * nothing to verify with; they add a passkey first. A missing or foreign
 * session reads as `STEP_UP_REQUIRED`.
 */
export async function requireFreshFactor(sessionId: string, db: Queryable = getAuthPool()): Promise<FactorCheck> {
  const { rows } = await db.query(
    `SELECT s."lastFactorVerifiedAt" AS "lastFactorVerifiedAt",
            EXISTS (SELECT 1 FROM "passkey" p WHERE p."userId" = s."userId") AS "hasPasskey",
            COALESCE(u."twoFactorEnabled", FALSE) AS "hasTotp"
     FROM "session" s JOIN "user" u ON u.id = s."userId"
     WHERE s.id = $1`,
    [sessionId],
  );
  const row = rows[0] as { lastFactorVerifiedAt: Date | string | null; hasPasskey: boolean; hasTotp: boolean } | undefined;
  if (!row) return { ok: false, code: "STEP_UP_REQUIRED" };
  if (!row.hasPasskey && !row.hasTotp) return { ok: false, code: "PASSKEY_FIRST" };
  if (!isFactorStepUpFresh(row.lastFactorVerifiedAt)) return { ok: false, code: "STEP_UP_REQUIRED" };
  return { ok: true };
}
