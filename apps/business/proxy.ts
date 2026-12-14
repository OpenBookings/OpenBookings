// apps/business/proxy.ts
import { NextRequest, NextResponse } from "next/server";
import { sessionForApp, sessionCookieNames } from "@openbookings/auth/server";
import { readAuthEnv } from "@openbookings/auth/env";
import { csrfRefusal } from "@openbookings/auth/same-origin";
import { auth } from "@/lib/auth"; // from packages/auth
import { getOnboardingFacts, wizardInProgress } from "@/lib/onboarding-facts";
import { onboardingWallDecision } from "@/lib/onboarding-wall";
import { headers } from "next/headers";
import { withTransaction } from "@openbookings/db";
import { propertyLinkRedirect } from "@/lib/property-link";
import { ensureDemoMembership, isTestingMode } from "@openbookings/demo";

const env = readAuthEnv();
const secureCookies = env.AUTH_BASE_URL.startsWith("https://");

// ---------------------------------------------------------------------------
// TEMP: wake-up investigation (Dec 2026).
// Logs one JSON line per request so Cockpit shows what wakes the container.
// To revert: delete this block, the two TEMP lines at the top of proxy(), and
// restore the original matcher at the bottom of this file.
// ---------------------------------------------------------------------------

/**
 * Mirrors the original matcher exactly. The matcher is widened below so every
 * request gets logged; this keeps CSRF, sign-in, onboarding wall and demo
 * membership running on the same paths as before, and nowhere else.
 */
function isGuardedPath(path: string): boolean {
  if (/^\/(dashboard|onboarding|account|support|invite|legal\/host-agreement)(\/|$)/.test(path)) {
    return true;
  }
  return path.startsWith("/api/") && !path.startsWith("/api/auth/") && !path.startsWith("/api/support/");
}

/** Token-like path segments (/sign/<token>, /invite/<token>) must not reach Cockpit. */
function redactPath(path: string): string {
  return path.replace(/[A-Za-z0-9_-]{20,}/g, ":redacted");
}

/** Host only: a full referer can carry tokens or query params. */
function refererHost(value: string | null): string | null {
  if (!value) return null;
  try {
    return new URL(value).host;
  } catch {
    return "invalid";
  }
}

function logWake(request: NextRequest) {
  const h = request.headers;
  console.log(
    JSON.stringify({
      wake: true,
      t: new Date().toISOString(),
      m: request.method,
      p: redactPath(request.nextUrl.pathname),
      ua: h.get("user-agent"),
      ref: refererHost(h.get("referer")),
      // Signed-in browser (e.g. your own open tab) vs anonymous monitor/bot.
      authed: sessionCookieNames(env.AUTH_COOKIE_PREFIX, secureCookies).some((n) => request.cookies.has(n)),
      // Client-side navigation / router.refresh / prefetch from an open tab.
      rsc: h.get("rsc") === "1",
      prefetch: h.has("next-router-prefetch") || (h.get("sec-purpose") ?? "").includes("prefetch"),
    }),
  );
}
// --------------------------- end TEMP block --------------------------------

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
  logWake(request); // TEMP: wake-up investigation
  if (!isGuardedPath(request.nextUrl.pathname)) return NextResponse.next(); // TEMP: keeps original scope

  // Cookie-authenticated API writes must come from this app's own pages, not
  // a sibling subdomain (SameSite=Lax lets those carry the session cookie).
  const refused = csrfRefusal(request.method, request.nextUrl.pathname, request.headers);
  if (refused) return refused;
  // The rest of this proxy is page routing (sign-in redirect, onboarding
  // wall, demo membership); API routes check their own session.
  if (request.nextUrl.pathname.startsWith("/api/")) return NextResponse.next();

  const rawSession = await auth.api.getSession({
    headers: await headers(),
  });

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

  // Route users to the right side of the onboarding wall here, before any
  // page renders: redirect()s inside pages that sit under a loading.tsx
  // boundary get turned into streamed client-side redirects, which trips a
  // React bug during chained navigations (vercel/next.js#63121).
  const path = request.nextUrl.pathname;
  if (path.startsWith("/dashboard") || path.startsWith("/onboarding")) {
    const facts = await getOnboardingFacts(session.user.id);
    // Testing mode: every host owns the demo organisation. Added here, ahead
    // of the wall, so a host's first dashboard request already counts it.
    // Outside testing mode a leftover membership has no effect.
    const testing = isTestingMode();
    let ensured = false;
    if (testing && !facts.hasDemoMembership) {
      await withTransaction((tx) => ensureDemoMembership(tx, { userId: session.user.id }));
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
    // TEMP (wake-up investigation): run on every request so each one gets
    // logged; isGuardedPath() keeps everything else on the original scope.
    // Still excluded: build assets (noise) and /api/support/ (its multipart
    // uploads would hit the proxy's 10 MB body limit, see original note below).
    "/((?!_next/static|_next/image|favicon\\.ico|api/support/).*)",

    // ORIGINAL matcher, restore after the investigation:
    // "/dashboard/:path*",
    // "/onboarding/:path*",
    // "/account/:path*",
    // "/support/:path*",
    // // Signing in before accepting an invitation; /invite sits outside the
    // // onboarding wall on purpose (a new team member has no org yet).
    // "/invite/:path*",
    // // The Host Agreement is for signed-in hosts only. Its pages check the
    // // session again themselves (app/legal/host-agreement/_lib/render.tsx).
    // // The Privacy notice for hosts (/legal/host-privacy) is left out on
    // // purpose: invitees and new hosts must be able to read it before they
    // // have an account.
    // "/legal/host-agreement/:path*",
    // // Not /sign: the page someone a host asks to accept the Host Agreement
    // // opens from their email (app/sign/[token]). They have no account; the
    // // token in the link is the key (lib/onboarding/sign-requests.ts).
    // // API writes, for the CSRF check above. Not /api/auth (better-auth checks
    // // origins itself) and not /api/support: its multipart uploads (up to
    // // 5 x 10 MB) would be buffered and cut at the proxy's 10 MB body limit,
    // // so supportRoute runs the same check itself.
    // "/api/((?!auth/|support/).*)",
  ],
};
