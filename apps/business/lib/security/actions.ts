"use server";

import { getSystemPool, withSystemTransaction } from "@openbookings/db";
import { activeOrgId } from "@/lib/active-org";
import { getServerSession, getSessionForGate } from "@/lib/auth";
import {
  confirmBackupCodesSavedFor,
  confirmWithBackupCodeFor,
  issueFirstBackupCodesFor,
  regenerateBackupCodesFor,
  resetMemberPasskeysFor,
  setTeamPasskeyRequirementFor,
  skipPasskeySetupFor,
  teamPasskeyChoiceFor,
  type Failure,
} from "./actions-core";
import { backupCodeStatus, type BackupCodeStatus } from "./backup-codes";
import { STALE_CODES_CODE } from "./passkey-flow";

/**
 * The security server actions. Results are `{ ok: true, ... }` or
 * `{ error, code? }`, the shape the step-up prompt understands: a
 * `STEP_UP_REQUIRED` refusal becomes a prompt, not an error.
 *
 * Which session each one reads is deliberate; do not "tidy" it:
 *
 * - `issueFirstBackupCodes`, `confirmBackupCodesSaved`, `confirmWithBackupCode`,
 *   `skipPasskeySetup` serve the gate pages (right after enrolling, or to get
 *   past "confirm"), so they use `getSessionForGate()`. Each checks for itself
 *   what it needs: a passkey, a session past the gate, a valid code, a
 *   non-required setup.
 * - The rest need an open gate and use `getServerSession()`.
 *
 * Confirming with a backup code never passes through a Better Auth endpoint,
 * which is why no `/two-factor/verify-backup-code` path exists to allow.
 */

const SIGNED_OUT: Failure = { code: "UNAUTHORIZED", error: "Sign in again to continue." };
const NO_ORG: Failure = { code: "NOT_FOUND", error: "We couldn't find your organisation." };

async function gateActor() {
  const session = await getSessionForGate();
  if (!session) return null;
  const by = (session.session as { impersonatedBy?: unknown }).impersonatedBy;
  return {
    userId: session.user.id,
    sessionId: session.session.id,
    impersonating: typeof by === "string" && by !== "",
  };
}

async function orgActor() {
  const session = await getServerSession();
  if (!session) return { failure: SIGNED_OUT };
  const orgId = await activeOrgId(session);
  if (!orgId) return { failure: NO_ORG };
  return { actor: { userId: session.user.id, sessionId: session.session.id, orgId } };
}

export type SecurityStatus = {
  ok: true;
  backupCodes: BackupCodeStatus;
  /** The team question, for an owner or general manager of the active org; else null. */
  team: { decided: boolean; required: boolean } | null;
};

/** What the Security page shows beyond Better Auth's own lists: backup codes and the team choice. */
export async function securityStatus(): Promise<SecurityStatus | Failure> {
  const session = await getServerSession();
  if (!session) return SIGNED_OUT;
  const db = getSystemPool();
  const orgId = await activeOrgId(session);
  const actor = { userId: session.user.id, sessionId: session.session.id };
  const [backupCodes, team] = await Promise.all([
    backupCodeStatus(actor.userId, db),
    orgId ? teamPasskeyChoiceFor(db, { ...actor, orgId }) : null,
  ]);
  return { ok: true, backupCodes, team };
}

export async function issueFirstBackupCodes() {
  const actor = await gateActor();
  if (!actor) return SIGNED_OUT;
  return withSystemTransaction((db) => issueFirstBackupCodesFor(db, actor));
}

/** "I've saved these codes" was ticked; `shownCode` is one of the codes shown, naming the set. */
export async function confirmBackupCodesSaved(shownCode: string) {
  const actor = await gateActor();
  if (!actor) return SIGNED_OUT;
  if (typeof shownCode !== "string" || shownCode.length === 0 || shownCode.length > 64) {
    return { code: STALE_CODES_CODE, error: "These codes were replaced. Get new codes." } satisfies Failure;
  }
  return confirmBackupCodesSavedFor(getSystemPool(), actor, shownCode);
}

export async function regenerateBackupCodes() {
  const session = await getServerSession();
  if (!session) return SIGNED_OUT;
  const by = (session.session as { impersonatedBy?: unknown }).impersonatedBy;
  const actor = {
    userId: session.user.id,
    sessionId: session.session.id,
    impersonating: typeof by === "string" && by !== "",
  };
  return withSystemTransaction((db) => regenerateBackupCodesFor(db, actor));
}

export async function confirmWithBackupCode(code: string) {
  const actor = await gateActor();
  if (!actor) return SIGNED_OUT;
  if (typeof code !== "string" || code.length > 64) {
    return { code: "WRONG_CODE", error: "That code didn't work. Check it and try again." };
  }
  // Not one transaction: a wrong try's audit row must survive for the
  // lockout. A right code's consume, stamp and audit row share one.
  return confirmWithBackupCodeFor(getSystemPool(), actor, code, withSystemTransaction);
}

export async function skipPasskeySetup() {
  const actor = await gateActor();
  if (!actor) return SIGNED_OUT;
  return withSystemTransaction((db) => skipPasskeySetupFor(db, actor));
}

export async function setTeamPasskeyRequirement(required: boolean) {
  const resolved = await orgActor();
  if (resolved.failure) return resolved.failure;
  return withSystemTransaction((db) => setTeamPasskeyRequirementFor(db, resolved.actor, required === true));
}

export async function resetMemberPasskeys(memberId: string) {
  const resolved = await orgActor();
  if (resolved.failure) return resolved.failure;
  if (typeof memberId !== "string" || !memberId) {
    return { code: "NOT_FOUND", error: "We couldn't find that team member." } satisfies Failure;
  }
  return withSystemTransaction((db) => resetMemberPasskeysFor(db, resolved.actor, memberId));
}
