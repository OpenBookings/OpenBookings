import { BRAND_NAME } from "@openbookings/site-config";
import { isPasskeyPromptCancelled, passkeyErrorMessage } from "@/lib/passkey-errors";
import { isStepUpRequired } from "@/lib/step-up";

/**
 * Pure parts of the passkey setup and confirm screens
 * (components/security/passkey-setup.tsx, app/(gate)/security/confirm), safe
 * to import in client components.
 */

export const BACKUP_CODES_FILE_NAME = "openbookings-backup-codes.txt";

/** The text of the downloaded file (and of Copy): who, when, the codes, and how to use them. */
export function backupCodesFileText({ email, codes, made }: { email: string; codes: string[]; made: Date }): string {
  const date = made.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const width = String(codes.length).length;
  return [
    `${BRAND_NAME} backup codes`,
    `Account: ${email}`,
    `Made: ${date}`,
    "",
    ...codes.map((code, i) => `${String(i + 1).padStart(width)}. ${code}`),
    "",
    "Each code signs you in once, when your passkey isn't with you.",
    "Keep this file somewhere safe.",
    "",
  ].join("\n");
}

type ClientResult = { data?: unknown; error?: { code?: string; message?: string } | null } | null | undefined;

export type AddPasskeyOutcome =
  | { kind: "added" }
  | { kind: "cancelled" }
  | { kind: "sign-in-again" }
  | { kind: "error"; message: string };

/**
 * What `authClient.passkey.addPasskey` (behind the step-up prompt) came back
 * with. A refusal for want of a recent sign-in can't be fixed on this page by
 * trying again: the host signs in again.
 */
export function addPasskeyOutcome(result: ClientResult): AddPasskeyOutcome {
  if (isStepUpRequired(result)) return { kind: "sign-in-again" };
  const error = result?.error;
  if (error) {
    if (isPasskeyPromptCancelled(error)) return { kind: "cancelled" };
    return { kind: "error", message: passkeyErrorMessage(error, "Could not add the passkey. Try again.") };
  }
  // No error and no data: the prompt (or the step-up check) was dismissed.
  return result?.data ? { kind: "added" } : { kind: "cancelled" };
}

export type BackupCodeOutcome = { kind: "confirmed" } | { kind: "locked" } | { kind: "error"; message: string };

/** What `confirmWithBackupCode` came back with. */
export function backupCodeOutcome(result: { ok?: boolean; code?: string; error?: string }): BackupCodeOutcome {
  if (result.ok) return { kind: "confirmed" };
  if (result.code === "LOCKED") return { kind: "locked" };
  return { kind: "error", message: result.error || "That code didn't work. Check it and try again." };
}

/**
 * What the setup page says when the first backup codes couldn't be made
 * (`issueFirstBackupCodes` refused, or `null` when the call itself failed),
 * and whether "Try again" can help. The passkey is in either way.
 */
export function firstCodesFailure(result: { code?: string; error?: string } | null): { message: string; retry: boolean } {
  // The passkey just added stamped the session; if that still isn't fresh
  // enough, another try here won't be either. The Security page can make them.
  if (result?.code === "STEP_UP_REQUIRED") {
    return { message: "You can make backup codes later on the Security page.", retry: false };
  }
  return { message: result?.error || "We couldn't make your backup codes. Try again.", retry: true };
}

/** The refusal of "I've saved these codes" when the codes on screen are no longer the current set. */
export const STALE_CODES_CODE = "STALE_CODES";

/**
 * What the setup page does once "I've saved these codes" was sent: go on, or
 * (another tab replaced the set on screen) say so first. Any other failure
 * still goes on: the Security page offers new codes later.
 */
export function codesSavedOutcome(result: { ok?: boolean; code?: string } | null): { kind: "done" } | { kind: "stale"; message: string } {
  if (result && !result.ok && result.code === STALE_CODES_CODE) {
    return { kind: "stale", message: "These codes were replaced. Get new codes on the Security page." };
  }
  return { kind: "done" };
}
