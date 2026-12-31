import { createHostAuth } from "@openbookings/auth/host";
import { sessionForApp } from "@openbookings/auth/server";
import { readAuthEnv } from "@openbookings/auth/env";
import { emailDomainAcceptsMail } from "@openbookings/mailing/email-domain";
import { sendMagicLink } from "@/lib/mailing/magic-link";
import { sendSecurityAlert } from "@/lib/mailing/security-alert";
import { sendInvitationEmail } from "@/lib/mailing/invitation";
import { forwardAuthEvent } from "@/lib/tirreno";
import { hostTrustedOrigins } from "@/lib/trusted-origins";
import { cache } from "react";
import { headers } from "next/headers";
import { gateFor } from "@/lib/security/gate";
import { serverSessionKept, sessionForGateKept } from "@/lib/security/session-gate";

const env = readAuthEnv();

export const auth = createHostAuth({
  baseURL: env.AUTH_BASE_URL,
  secret: env.BETTER_AUTH_SECRET,
  databaseUrl: (process.env.AUTH_DATABASE_URL || process.env.DATABASE_URL)!,
  sendMagicLink,
  sendSecurityAlert,
  sendInvitationEmail,
  acceptsMail: (email) => emailDomainAcceptsMail(email),
  onAuthEvent: forwardAuthEvent,
  cookiePrefix: env.AUTH_COOKIE_PREFIX,
  trustedOrigins: hostTrustedOrigins(process.env.NODE_ENV),
});

/**
 * The current request's session, whatever the passkey gate decides (unless
 * the session row is gone: then null, as signed out). Only the
 * gate itself may use it (lib/security/actions.ts and app/(gate)/): that is how
 * a gated member confirms with a backup code or adds a passkey. Anywhere else
 * it silently opens the gate; lib/security/gate-imports.test.ts holds the line.
 *
 * Wrapped in React's request-scoped cache so every server component/action in
 * the same render sees the exact same session. Every read goes through
 * sessionForApp: an already-issued cookie from the guest app (or a session row
 * stamped with the wrong portal) resolves to null here, on every route — the
 * sign-in-time hook alone can't catch a cookie that was issued before it or
 * injected across apps.
 */
export const getSessionForGate = cache(async () => {
  const session = sessionForApp(await auth.api.getSession({ headers: await headers() }), "business");
  if (!session) return null;
  // Better Auth's cookie cache can hand over a session for up to 60 s after
  // its row was deleted (a passkey reset, "sign out everywhere"): the gate
  // reads the row, and a missing one is signed out. Cached per request, so
  // getServerSession reuses this read.
  return sessionForGateKept(await gateFor(session)) ? session : null;
});

/**
 * Single source of truth for the current request's session on the server.
 * Null when signed out (also when the session row is gone: "signed-out"),
 * and null while the passkey gate stops the session ("confirm" or
 * "setup-required"; see lib/security/gate.ts). The proxy sends
 * such a session's page requests to the gate pages; this keeps it out of
 * everything else (server actions, API routes, pages the proxy skips).
 *
 * "setup-optional" passes on purpose: the proxy sends pages to the setup page
 * until the member chooses "Not now", but server code must still work for
 * someone who did. Pages are the only place it is redirected.
 */
export const getServerSession = cache(async () => {
  const session = await getSessionForGate();
  if (!session) return null;
  return serverSessionKept(await gateFor(session)) ? session : null;
});
