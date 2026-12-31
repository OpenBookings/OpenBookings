// apps/business/proxy.ts
import { NextRequest, NextResponse } from "next/server";
import { sessionForApp, sessionCookieNames } from "@openbookings/auth/server";
import { readAuthEnv } from "@openbookings/auth/env";
import { csrfRefusal } from "@openbookings/auth/same-origin";
import { auth } from "@/lib/auth"; // from packages/auth
import { getOnboardingFacts, wizardInProgress } from "@/lib/onboarding-facts";
import { onboardingWallDecision } from "@/lib/onboarding-wall";
import { withSystemTransaction } from "@openbookings/db";
import { propertyLinkRedirect } from "@/lib/property-link";
import { ensureDemoMembership, isTestingMode } from "@openbookings/demo";
import { readGateDecision } from "@/lib/security/gate";
import { gateNeverRedirects, passkeyGateRedirect } from "@/lib/security/gate-redirect";

const env = readAuthEnv();
const secureCookies = env.AUTH_BASE_URL.startsWith("https://");

/**
 * Redirect to /login and expire this app's session cookies. Without the
 * expiry, a guest-app session cookie presented here would bounce every
 * request through this redirect instead of landing on a clean sign-in.
 * __Host- cookies can only be expired by a Set-Cookie that satisfies the
 * same prefix rules (Secure, Path=/, no Domain).
 */
function redirectToLogin(request: NextRequest, withRedirectParam: boolean) {
  const loginUrl = new URL("/login", request.url);
  if (withRedirectParam) {
    loginUrl.searchParams.set("redirect", request.nextUrl.pathname);
  }
  const response = NextResponse.redirect(loginUrl);
  for (const name of sessionCookieNames(env.AUTH_COOKIE_PREFIX, secureCookies)) {
    response.cookies.set(name, "", {
      maxAge: 0,
      path: "/",
      secure: secureCookies,
    });
  }
  return response;
}

export async function proxy(request: NextRequest) {
  // Cookie-authenticated API writes must come from this app's own pages, not
  // a sibling subdomain (SameSite=Lax lets those carry the session cookie).
  const refused = csrfRefusal(request.method, request.nextUrl.pathname, request.headers);
  if (refused) return refused;
  // The rest of this proxy is page routing (sign-in redirect, onboarding
  // wall, demo membership); API routes check their own session.
  if (request.nextUrl.pathname.startsWith("/api/")) return NextResponse.next();

  // The request's own headers: the same ones next/headers would return here.
  const rawSession = await auth.api.getSession({ headers: request.headers });

  if (!rawSession) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirect", request.nextUrl.pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Re-check account_type and portal on every request: the sign-in-time hook
  // never sees an already-issued cookie carried over from the guest app.
  const session = sessionForApp(rawSession, "business");
  if (!session) {
    return redirectToLogin(request, false);
  }

  // The passkey gate, ahead of everything else a page needs: a passkey holder
  // whose session no factor has confirmed goes to /security/confirm, a member
  // who must (or may) add a passkey to /security/setup, with the page asked
  // for as ?next=. Read from the database on every page request, never the
  // cookie cache, so a confirmation counts on the next request; server code
  // reads it again through getServerSession(). Not passed on in a header: on
  // a path this proxy skips, a client could send that header itself.
  const path = request.nextUrl.pathname;
  if (!gateNeverRedirects(path)) {
    const decision = await readGateDecision(session);
    // The session row is gone (a passkey reset, "sign out everywhere") while
    // the cookie cache still carries it: signed out, cookies cleared.
    if (decision === "signed-out") return redirectToLogin(request, true);
    const gate = passkeyGateRedirect(decision, request.nextUrl);
    if (gate) return NextResponse.redirect(new URL(gate, request.url));
  }

  // Route users to the right side of the onboarding wall here, before any
  // page renders: redirect()s inside pages that sit under a loading.tsx
  // boundary get turned into streamed client-side redirects, which trips a
  // React bug during chained navigations (vercel/next.js#63121).
  if (path.startsWith("/dashboard") || path.startsWith("/onboarding")) {
    const facts = await getOnboardingFacts(session.user.id);
    // Testing mode: every host owns the demo organisation. Added here, ahead
    // of the wall, so a host's first dashboard request already counts it.
    // Outside testing mode a leftover membership has no effect.
    const testing = isTestingMode();
    let ensured = false;
    if (testing && !facts.hasDemoMembership) {
      await withSystemTransaction((tx) => ensureDemoMembership(tx, { userId: session.user.id }));
      ensured = true;
    }
    const decision = onboardingWallDecision({
      path,
      hasCompletedOrg: facts.hasCompletedOrg,
      hasDemoMembership: testing && (facts.hasDemoMembership || ensured),
      wizardInProgress: wizardInProgress(facts),
    });
    if (decision !== "allow") {
      return NextResponse.redirect(new URL(decision, request.url));
    }
    // `?property=<id>` deep links: switch the session's hotel (if the user can
    // read it), then drop the param. A refused id changes nothing.
    const sessionId = session.session.id;
    if (typeof sessionId === "string" && sessionId) {
      const clean = await propertyLinkRedirect(request.nextUrl, { userId: session.user.id, sessionId }, {}, request.headers);
      if (clean) return NextResponse.redirect(clean);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/onboarding/:path*",
    "/account/:path*",
    "/support/:path*",
    // Signing in before accepting an invitation; /invite sits outside the
    // onboarding wall on purpose (a new team member has no org yet).
    "/invite/:path*",
    // The passkey gate's own pages: they need a sign-in, and are never
    // redirected by the gate (lib/security/gate-redirect.ts).
    "/security/:path*",
    // The Host Agreement is for signed-in hosts only. Its pages check the
    // session again themselves (app/legal/host-agreement/_lib/render.tsx).
    // The Privacy notice for hosts (/legal/host-privacy) is left out on
    // purpose: invitees and new hosts must be able to read it before they
    // have an account.
    "/legal/host-agreement/:path*",
    // Not /sign: the page someone a host asks to accept the Host Agreement
    // opens from their email (app/sign/[token]). They have no account; the
    // token in the link is the key (lib/onboarding/sign-requests.ts).
    // API writes, for the CSRF check above. Not /api/auth (better-auth checks
    // origins itself).
    "/api/((?!auth/).*)",
  ],
};
