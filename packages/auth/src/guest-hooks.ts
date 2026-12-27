import { APIError } from "better-auth";
import { createAuthMiddleware, getSessionFromCtx } from "better-auth/api";

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

/**
 * Guests have no step-up clock (that is host-only, see step-up-hooks.ts). The
 * one thing a stolen guest cookie must not do is add its own passkey, which
 * would outlive the session and give a permanent way back in. So adding a
 * passkey needs a sign-in from the last 24 hours: the session row's
 * `createdAt`, read from the database by `getSessionFromCtx`'s session lookup.
 */
export const PASSKEY_SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const REGISTRATION_PATHS = new Set(["/passkey/generate-register-options", "/passkey/verify-registration"]);

export function isSessionFreshForPasskey(
  createdAt: Date | string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!createdAt) return false;
  const at = new Date(createdAt).getTime();
  if (Number.isNaN(at)) return false;
  return now.getTime() - at < PASSKEY_SESSION_MAX_AGE_MS;
}

/**
 * The refusal for a registration request, or null to let it through.
 *
 * Two reasons to refuse. The email is unverified: the row may have been
 * squatted on someone else's address, and when the real owner later proves it
 * by magic link, Better Auth's cleanup removes the squatter's IdP links and
 * sessions but not passkeys (GHSA-gv93-27wp-8wff). Or the session is stale
 * (see `PASSKEY_SESSION_MAX_AGE_MS`).
 */
export function passkeyRegistrationRefusal(
  path: string,
  session: { createdAt: Date | string | null | undefined; emailVerified: boolean | null | undefined },
  now: Date = new Date(),
): { code: "REAUTH_REQUIRED" | "EMAIL_NOT_VERIFIED"; message: string } | null {
  if (!REGISTRATION_PATHS.has(path)) return null;
  if (session.emailVerified !== true) {
    return {
      code: "EMAIL_NOT_VERIFIED",
      message: "Sign in with a link sent to your email address before adding a passkey.",
    };
  }
  if (isSessionFreshForPasskey(session.createdAt, now)) return null;
  return { code: "REAUTH_REQUIRED", message: "For your security, sign in again to add a passkey." };
}

/** Before-hook: applies `passkeyRegistrationRefusal`. No session is left to the plugin (401). */
export async function refuseStalePasskeyRegistration(ctx: HookContext): Promise<void> {
  if (!REGISTRATION_PATHS.has(ctx.path)) return;
  const session = await getSessionFromCtx(ctx);
  if (!session) return;
  const refusal = passkeyRegistrationRefusal(ctx.path, {
    createdAt: session.session.createdAt,
    emailVerified: session.user.emailVerified,
  });
  if (refusal) throw new APIError("FORBIDDEN", refusal);
}

/**
 * `emailVerification.beforeEmailVerification` for the guest instance.
 *
 * Better Auth calls it only on the plain /verify-email branch: a token for an
 * address that is not yet verified, which flips the row to verified. Guests
 * never need that: the magic link proves the address itself (and clears
 * access gained before the proof), and changing email runs through the
 * change-email tokens, which take another branch that does not call this.
 * Left open, it verified a row someone else had squatted without removing the
 * squatter's IdP link, sessions or passkeys (GHSA-j524-cj9r-hjxv).
 */
export async function refusePlainEmailVerification(): Promise<never> {
  throw new APIError("FORBIDDEN", {
    code: "EMAIL_VERIFICATION_DISABLED",
    message: "This link can no longer be used. Sign in with a link from the sign-in page instead.",
  });
}

/**
 * Before-hook: an email change to an address that can't receive mail stops
 * here, before the current inbox is asked to confirm it.
 */
export async function refuseUndeliverableNewEmail(
  ctx: HookContext,
  acceptsMail: ((email: string) => Promise<boolean>) | undefined,
): Promise<void> {
  if (ctx.path !== "/change-email" || !acceptsMail) return;
  const newEmail = (ctx.body as { newEmail?: unknown } | undefined)?.newEmail;
  // Only for someone signed in; the endpoint itself refuses everyone else.
  if (typeof newEmail !== "string" || !(await getSessionFromCtx(ctx))) return;
  if (await acceptsMail(newEmail)) return;
  throw new APIError("UNPROCESSABLE_ENTITY", {
    code: "UNDELIVERABLE_EMAIL",
    message: "This address can't receive email.",
  });
}

/** Whether an endpoint's result is a failure. After-hooks also run for failed requests. */
export function endpointFailed(returned: unknown): boolean {
  if (returned instanceof Error) return true;
  if (returned instanceof Response) return !returned.ok;
  const status = returned as { status?: unknown; statusCode?: unknown } | null | undefined;
  const code = typeof status?.statusCode === "number" ? status.statusCode : status?.status;
  return typeof code === "number" && code >= 400;
}
