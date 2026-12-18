import { PASSKEY_GATE_PATHS, type PasskeyGateDecision, type PasskeyGateFacts } from "@openbookings/auth/passkey-gate";
import { gateReturnPath } from "./gate-redirect";

/**
 * The gate pages' rules (app/(gate)/security/setup and /confirm), pure so
 * they can be tested without a request.
 */

/**
 * - new-account: a host's first sign-in, before onboarding. They will be the
 *   owner, so there is no "Not now".
 * - required: the hotel requires passkeys, or it has no owner or general
 *   manager with one and this member is one of them.
 * - optional: an invited member, asked once; "Not now" is there.
 */
export type PasskeySetupMode = "new-account" | "required" | "optional";

export function setupModeFor(
  decision: PasskeyGateDecision,
  facts: Pick<PasskeyGateFacts, "newAccount">,
): PasskeySetupMode | null {
  if (decision === "setup-required") return facts.newAccount ? "new-account" : "required";
  if (decision === "setup-optional") return "optional";
  return null;
}

const PLAIN_SUBTITLE = "A passkey keeps your hotel safe.";

/** The line under "Secure your account". When it is required, it says why. */
export function setupSubtitle(
  mode: PasskeySetupMode,
  why: Pick<PasskeyGateFacts, "anyOrgRequiresPasskey" | "ownerOrGmOfOrgWithoutHolder">,
  requiringOrgName: string | null,
): string {
  if (mode !== "required") return PLAIN_SUBTITLE;
  if (why.ownerOrGmOfOrgWithoutHolder) return "Your hotel needs an owner or general manager with a passkey.";
  if (why.anyOrgRequiresPasskey) return `${requiringOrgName?.trim() || "Your hotel"} asks everyone for a passkey.`;
  return PLAIN_SUBTITLE;
}

/** Where the setup page goes once the passkey and codes are done (or "Not now"). */
export function pathAfterSetup(mode: PasskeySetupMode, next: unknown): string {
  return mode === "new-account" ? "/onboarding" : gateReturnPath(next);
}

/**
 * A gate page opened while the gate wants the other one, or nothing: where
 * to go instead (the other gate page keeps `next`), or null to stay.
 */
export function gatePageRedirect(
  page: "setup" | "confirm",
  decision: PasskeyGateDecision,
  next: unknown,
): string | null {
  if (decision === "allow") return gateReturnPath(next);
  if (decision === "signed-out") return loginPathAfterSignOut(next);
  const wanted = decision === "confirm" ? "confirm" : "setup";
  if (wanted === page) return null;
  return `${PASSKEY_GATE_PATHS[wanted]}?${new URLSearchParams({ next: gateReturnPath(next) })}`;
}

/**
 * Where "Sign out" (and "Sign in again") on a gate page goes: the login page,
 * with the member's destination as its `?redirect=`, made safe the same way
 * as `next` (gateReturnPath), so signing in again picks up where they were.
 */
export function loginPathAfterSignOut(destination: unknown): string {
  return `/login?${new URLSearchParams({ redirect: gateReturnPath(destination) })}`;
}
