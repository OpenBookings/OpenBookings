import { APIError } from "better-auth";
import { createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { passkeyGateDecision, type PasskeyGateFacts } from "./passkey-gate";

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

export type ReadPasskeyGateFacts = (input: {
  userId: string;
  sessionId: string;
  impersonating: boolean;
}) => Promise<PasskeyGateFacts>;

/**
 * What a gated session may still call: read its own session, sign out, add a
 * passkey or sign in with one (and list its passkeys), confirm with an
 * authenticator code (a host who set one up earlier; Better Auth's two-factor
 * plugin endpoints), and sign in again. Exact paths, so a gated session cannot
 * rename or delete passkeys. Our own backup codes never pass through Better
 * Auth: they go through the confirmWithBackupCode server action.
 */
const EXACT_PATHS = new Set([
  "/get-session",
  "/sign-out",
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
  "/passkey/generate-authenticate-options",
  "/passkey/verify-authentication",
  "/passkey/list-user-passkeys",
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code",
  "/magic-link/verify",
]);
const PREFIX_PATHS = ["/sign-in/"];

export function allowedWhileGated(path: string): boolean {
  return EXACT_PATHS.has(path) || PREFIX_PATHS.some((prefix) => path.startsWith(prefix));
}

/**
 * The passkey gate at /api/auth. The proxy keeps a gated session off pages and
 * getServerSession() keeps it out of server code, but the cookie can still
 * call Better Auth directly: list the team, switch hotels, invite someone.
 *
 * Gated means "confirm" (a passkey holder whose session no factor has
 * stamped) or "setup-required"; "signed-out" (the session row is gone) is
 * refused as having no session. "setup-optional" is not refused: a member who
 * chose "Not now" works normally, and only pages ask again.
 *
 * The ids come from the verified session (signed cookie cache or the session
 * row), never from the request; readPasskeyGateFacts trusts them. A failed
 * session or facts read throws, so the request fails closed.
 */
export async function refuseWhileGated(ctx: HookContext, readFacts: ReadPasskeyGateFacts): Promise<void> {
  if (allowedWhileGated(ctx.path)) return;
  // A read that throws fails the request (closed), as in stepUp.before.
  const session = await getSessionFromCtx(ctx);
  if (!session) return;
  const impersonatedBy = (session.session as { impersonatedBy?: string | null }).impersonatedBy;
  const decision = passkeyGateDecision(
    await readFacts({
      userId: session.user.id,
      sessionId: session.session.id,
      impersonating: impersonatedBy != null && impersonatedBy !== "",
    }),
  );
  // The session row is gone (a passkey reset, "sign out everywhere") though
  // the cookie cache still carries it: no session at all.
  if (decision === "signed-out") {
    throw new APIError("UNAUTHORIZED", { message: "Sign in again to continue.", code: "SESSION_ENDED" });
  }
  if (decision === "confirm" || decision === "setup-required") {
    throw new APIError("FORBIDDEN", {
      message:
        decision === "confirm"
          ? "Confirm it's you with your passkey before continuing."
          : "Add a passkey before continuing.",
      code: "PASSKEY_REQUIRED",
    });
  }
}
