import type { PasskeyGateDecision } from "@openbookings/auth/passkey-gate";

/**
 * What lib/auth.ts does with the gate's decision for a verified session, pure
 * so it can be tested (lib/auth.ts itself needs the auth env to import).
 */

/**
 * The gate pages' session read: every session except one whose row is gone. Better
 * Auth's cookie cache can hand a session over for up to 60 s after a passkey
 * reset or "sign out everywhere" deleted it; that is signed out.
 */
export function sessionForGateKept(decision: PasskeyGateDecision): boolean {
  return decision !== "signed-out";
}

/**
 * getServerSession(): only a session the gate lets through. "setup-optional"
 * passes on purpose (see getServerSession); "confirm", "setup-required" and
 * "signed-out" do not.
 */
export function serverSessionKept(decision: PasskeyGateDecision): boolean {
  return decision === "allow" || decision === "setup-optional";
}
