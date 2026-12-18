import type { Queryable } from "@openbookings/db";
import { DEMO_ORG_ID } from "@openbookings/mode";
import {
  isHolderRole,
  LAST_PASSKEY_HOLDER_CODE,
  LAST_PASSKEY_HOLDER_MESSAGE,
} from "@openbookings/auth/last-passkey-holder";
import { canManageTeamIn } from "@/lib/team/rules";
import {
  insertFirstBackupCodes,
  lockBackupCodes,
  markBackupCodesSaved,
  replaceBackupCodes,
  type Transact,
  verifyBackupCodeForSession,
} from "./backup-codes";
import { requireFreshFactor } from "./factor-check";
import { STALE_CODES_CODE } from "./passkey-flow";
import { readGateDecision } from "./gate";

/**
 * The logic of the security server actions (actions.ts), with the database
 * and the already-resolved actor passed in so it can be tested against
 * Postgres. actions.ts only resolves the session and the active org.
 */

/** `ok` is absent so that `result.ok` narrows the union. */
export type Failure = { ok?: undefined; error: string; code: string };
export type Actor = { userId: string; sessionId: string; impersonating?: boolean };
export type OrgActor = Actor & { orgId: string };

const fail = (code: string, error: string): Failure => ({ code, error });

const STEP_UP_ERRORS = {
  STEP_UP_REQUIRED: "Verify with your passkey to continue.",
  PASSKEY_FIRST: "Add a passkey first.",
} as const;

async function freshFactor(db: Queryable, sessionId: string): Promise<Failure | null> {
  const check = await requireFreshFactor(sessionId, db);
  return check.ok ? null : fail(check.code, STEP_UP_ERRORS[check.code]);
}

async function audit(
  db: Queryable,
  action: string,
  actorUserId: string,
  extra: { targetUserId?: string; organizationId?: string; detail?: object } = {},
) {
  await db.query(
    `INSERT INTO audit_log (action, actor_user_id, target_user_id, organization_id, detail)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      action,
      actorUserId,
      extra.targetUserId ?? null,
      extra.organizationId ?? null,
      extra.detail ? JSON.stringify(extra.detail) : null,
    ],
  );
}

async function hasPasskey(db: Queryable, userId: string): Promise<boolean> {
  const { rows } = await db.query(`SELECT EXISTS (SELECT 1 FROM "passkey" WHERE "userId" = $1) AS has`, [userId]);
  return (rows[0] as { has: boolean }).has;
}

/**
 * The first set, for a passkey holder who has never had codes. The session
 * must have verified a factor (enrolling a passkey stamps it): a session
 * that is only gated at "confirm" must not be able to mint the codes that
 * would confirm it. Impersonation never takes a host's first set. The
 * codes' lock comes before the checks, so a reset that commits meanwhile is
 * seen (no passkey, no session) rather than followed by a new set.
 */
export async function issueFirstBackupCodesFor(
  db: Queryable,
  actor: Actor,
): Promise<{ ok: true; codes: string[] } | Failure> {
  if (actor.impersonating) return fail("IMPERSONATING", "Backup codes can't be created while impersonating.");
  await lockBackupCodes(actor.userId, db);
  if (!(await hasPasskey(db, actor.userId))) return fail("PASSKEY_FIRST", STEP_UP_ERRORS.PASSKEY_FIRST);
  const refused = await freshFactor(db, actor.sessionId);
  if (refused) return refused;
  const codes = await insertFirstBackupCodes(actor.userId, db);
  if (!codes) return fail("CODES_EXIST", "You already have backup codes. Generate new ones from the Security page.");
  return { ok: true, codes };
}

/**
 * A new set, replacing the old. Backup codes stand in for a passkey, so a
 * user without one gets none (an authenticator app alone is not enough), and
 * an impersonator never takes a host's codes. Locks first, as above, so a
 * replacement queued behind a reset sees the reset and is refused.
 */
export async function regenerateBackupCodesFor(
  db: Queryable,
  actor: Actor,
): Promise<{ ok: true; codes: string[] } | Failure> {
  if (actor.impersonating) return fail("IMPERSONATING", "Backup codes can't be created while impersonating.");
  await lockBackupCodes(actor.userId, db);
  if (!(await hasPasskey(db, actor.userId))) return fail("PASSKEY_FIRST", STEP_UP_ERRORS.PASSKEY_FIRST);
  const refused = await freshFactor(db, actor.sessionId);
  if (refused) return refused;
  const codes = await replaceBackupCodes(actor.userId, db);
  await audit(db, "security.backup-codes-regenerated", actor.userId);
  return { ok: true, codes };
}

/**
 * The host ticked "I've saved these codes" (setup page, or new codes on the
 * Security page). `shownCode` is one of the codes on their screen: only that
 * set is marked saved, and only while it is the current one (another tab may
 * have replaced it). Only a session past the gate, for its own unused codes:
 * a session waiting at "confirm" has not proved it is the host, and an
 * impersonator never saw the codes.
 */
export async function confirmBackupCodesSavedFor(
  db: Queryable,
  actor: Actor,
  shownCode: string,
): Promise<{ ok: true } | Failure> {
  if (actor.impersonating) return fail("IMPERSONATING", "Backup codes can't be marked as saved while impersonating.");
  const decision = await readGateDecision({ user: { id: actor.userId }, session: { id: actor.sessionId } }, db);
  if (decision !== "allow") return fail("CONFIRM_FIRST", "Confirm it's you first.");
  const marked = await markBackupCodesSaved(actor.userId, shownCode, db);
  if (marked === "stale") return fail(STALE_CODES_CODE, "These codes were replaced. Get new codes.");
  if (marked === "no-codes") return fail("NO_CODES", "You have no backup codes to save.");
  return { ok: true };
}

/**
 * Get past "confirm" with a backup code. Impersonation is refused before
 * anything is read or written: a staff session must never be stamped with
 * the host's factor (it could then pass step-up and add its own passkey,
 * invite or change the email), and its guesses must not count towards the
 * host's lockout.
 */
export async function confirmWithBackupCodeFor(
  db: Queryable,
  actor: Actor,
  code: string,
  transact: Transact,
): Promise<{ ok: true } | Failure> {
  if (actor.impersonating) return fail("IMPERSONATING", "Backup codes can't be used while impersonating.");
  const result = await verifyBackupCodeForSession(actor, code, db, transact);
  if (result.ok) return { ok: true };
  if (result.reason === "locked") return fail("LOCKED", "Too many wrong tries. Try again in 15 minutes.");
  if (result.reason === "signed-out") return fail("UNAUTHORIZED", "Sign in again to continue.");
  return fail("WRONG_CODE", "That code didn't work. Check it and try again.");
}

export async function skipPasskeySetupFor(db: Queryable, actor: Actor): Promise<{ ok: true } | Failure> {
  const decision = await readGateDecision({ user: { id: actor.userId }, session: { id: actor.sessionId } }, db);
  if (decision === "setup-required") {
    return fail("SETUP_REQUIRED", "Your team requires a passkey, so this can't be skipped.");
  }
  // Only the optional setup page may skip: a "confirm"-gated session has a passkey to use.
  if (decision !== "setup-optional") return fail("NOT_OPTIONAL", "There's nothing to skip.");
  await db.query(
    `UPDATE "user" SET passkey_setup_skipped_at = COALESCE(passkey_setup_skipped_at, now()) WHERE id = $1`,
    [actor.userId],
  );
  return { ok: true };
}

async function roleIn(db: Queryable, orgId: string, userId: string): Promise<string | null> {
  const { rows } = await db.query(`SELECT role FROM "member" WHERE "organizationId" = $1 AND "userId" = $2`, [
    orgId,
    userId,
  ]);
  return (rows[0] as { role: string } | undefined)?.role ?? null;
}

const NOT_ALLOWED = fail("NOT_ALLOWED", "Only an owner or general manager can do this.");

export async function setTeamPasskeyRequirementFor(
  db: Queryable,
  actor: OrgActor,
  required: boolean,
): Promise<{ ok: true } | Failure> {
  if (!canManageTeamIn(actor.orgId, await roleIn(db, actor.orgId, actor.userId))) return NOT_ALLOWED;
  const refused = await freshFactor(db, actor.sessionId);
  if (refused) return refused;
  const { rows: updated } = await db.query(
    `UPDATE org_profile
        SET auth_policy = COALESCE(auth_policy, '{}'::jsonb) || jsonb_build_object('requirePasskey', $2::boolean)
      WHERE organization_id = $1
    RETURNING organization_id`,
    [actor.orgId, required],
  );
  if (updated.length === 0) return fail("NOT_FOUND", "We couldn't find your organisation.");
  await audit(db, "security.passkey-requirement-changed", actor.userId, {
    organizationId: actor.orgId,
    detail: { required },
  });
  return { ok: true };
}

/**
 * The team question for the Security page: null unless the actor may answer
 * it (owner or general manager, not in the demo org). `decided` is whether
 * `auth_policy` holds `requirePasskey` at all, true or false.
 */
export async function teamPasskeyChoiceFor(
  db: Queryable,
  actor: OrgActor,
): Promise<{ decided: boolean; required: boolean } | null> {
  if (!canManageTeamIn(actor.orgId, await roleIn(db, actor.orgId, actor.userId))) return null;
  const { rows } = await db.query(
    `SELECT COALESCE(auth_policy ? 'requirePasskey', false) AS decided,
            COALESCE(auth_policy->>'requirePasskey' = 'true', false) AS required
       FROM org_profile WHERE organization_id = $1`,
    [actor.orgId],
  );
  const row = rows[0] as { decided: boolean; required: boolean } | undefined;
  return { decided: row?.decided ?? false, required: row?.required ?? false };
}

/**
 * Orgs (not the demo one) where this user is owner or admin with a passkey and
 * nobody else in those roles has one: removing their passkeys would leave the
 * hotel without a holder.
 */
async function leavesOrgWithoutHolder(db: Queryable, targetUserId: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT EXISTS (
       SELECT 1 FROM "member" m
       WHERE m."userId" = $1 AND m."organizationId" <> $2 AND m.role ~ '(^|,)\\s*(owner|admin)\\s*(,|$)'
         AND EXISTS (SELECT 1 FROM "passkey" tp WHERE tp."userId" = $1)
         AND NOT EXISTS (
           SELECT 1 FROM "member" h JOIN "passkey" hp ON hp."userId" = h."userId"
           WHERE h."organizationId" = m."organizationId" AND h."userId" <> $1
             AND h.role ~ '(^|,)\\s*(owner|admin)\\s*(,|$)'
         )
     ) AS blocked`,
    [targetUserId, DEMO_ORG_ID],
  );
  return (rows[0] as { blocked: boolean }).blocked;
}

/**
 * Whether the user is also a member of a hotel other than `orgId` (never
 * counting the demo organisation). A reset takes away their passkeys
 * everywhere, so one hotel may not decide it for another.
 */
async function worksAtAnotherHotel(db: Queryable, userId: string, orgId: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT EXISTS (
       SELECT 1 FROM "member" WHERE "userId" = $1 AND "organizationId" <> $2 AND "organizationId" <> $3
     ) AS other`,
    [userId, orgId, DEMO_ORG_ID],
  );
  return (rows[0] as { other: boolean }).other;
}

export const OTHER_HOTEL_CODE = "OTHER_HOTEL";
export const OTHER_HOTEL_MESSAGE = "They also work at another hotel. Ask them to use a backup code, or contact support.";

/**
 * Take away a member's passkeys, backup codes and sessions, so they sign in
 * again and set up a new passkey. Run inside a transaction: the deletes and
 * the audit row land together. The refusals that only read come before the
 * step-up, so a certain refusal costs no passkey prompt.
 */
export async function resetMemberPasskeysFor(
  db: Queryable,
  actor: OrgActor,
  memberId: string,
): Promise<{ ok: true } | Failure> {
  const actorRole = await roleIn(db, actor.orgId, actor.userId);
  if (!canManageTeamIn(actor.orgId, actorRole)) return NOT_ALLOWED;

  const { rows } = await db.query(`SELECT "userId", role FROM "member" WHERE id = $1 AND "organizationId" = $2`, [
    memberId,
    actor.orgId,
  ]);
  const target = rows[0] as { userId: string; role: string } | undefined;
  if (!target) return fail("NOT_FOUND", "We couldn't find that team member.");
  if (target.userId === actor.userId) {
    return fail("NOT_YOURSELF", "You can't reset your own passkeys. Ask another owner or general manager.");
  }
  // Only an owner touches an owner, as in Better Auth's own rules.
  if (/(^|,)\s*owner\s*(,|$)/.test(target.role) && !/(^|,)\s*owner\s*(,|$)/.test(actorRole ?? "")) {
    return NOT_ALLOWED;
  }

  if (await worksAtAnotherHotel(db, target.userId, actor.orgId)) return fail(OTHER_HOTEL_CODE, OTHER_HOTEL_MESSAGE);
  if (isHolderRole(target.role) && (await leavesOrgWithoutHolder(db, target.userId))) {
    return fail(LAST_PASSKEY_HOLDER_CODE, LAST_PASSKEY_HOLDER_MESSAGE);
  }

  const refused = await freshFactor(db, actor.sessionId);
  if (refused) return refused;

  // Behind the codes' lock, so a first issue or replacement running now can't
  // leave its set behind, and one queued behind this sees the reset.
  await lockBackupCodes(target.userId, db);
  await db.query(`DELETE FROM "passkey" WHERE "userId" = $1`, [target.userId]);
  await db.query(`DELETE FROM host_backup_codes WHERE user_id = $1`, [target.userId]);
  await db.query(`DELETE FROM "session" WHERE "userId" = $1`, [target.userId]);
  // Back to square one: without a passkey they must set one up, not coast on an old "Not now".
  await db.query(`UPDATE "user" SET passkey_setup_skipped_at = NULL, backup_codes_saved_at = NULL WHERE id = $1`, [
    target.userId,
  ]);
  await audit(db, "security.passkeys-reset", actor.userId, {
    targetUserId: target.userId,
    organizationId: actor.orgId,
  });
  return { ok: true };
}
