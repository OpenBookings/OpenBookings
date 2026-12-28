import { beforeEach, describe, expect, test } from "bun:test";
import { NextRequest } from "next/server";
// Not next/experimental/testing/server: importing it patches console in a way
// that breaks console.error for every test file that runs after this one.
// Next compiles matchers with this same (untyped) path-to-regexp build.
// @ts-expect-error Next ships this build without type declarations.
import { pathToRegexp as compileMatcher } from "next/dist/compiled/path-to-regexp";
const pathToRegexp = compileMatcher as (source: string) => RegExp;
import { mockModules } from "@/lib/mock-modules";

const calls: string[] = [];
// Per test: the signed-in session, the onboarding facts and the gate's answer.
let currentSession: unknown = null;
let onboardingFacts: Record<string, unknown> = {};
let gateDecision = "allow";

await mockModules(
  import.meta.dir,
  {
    "@openbookings/auth/env": () => ({
      readAuthEnv: () => ({ BETTER_AUTH_SECRET: "x".repeat(32), AUTH_COOKIE_PREFIX: "ob-host", AUTH_BASE_URL: "https://business.openbookings.co" }),
    }),
    "@/lib/auth": () => ({
      auth: {
        api: {
          getSession: async () => {
            calls.push("getSession");
            return currentSession;
          },
        },
      },
      // Same export shape as the other tests' mocks of this module: bun keeps
      // the first shape, so a missing export would stay missing for them
      // (app/api/consent/route.ts imports getSessionForGate).
      getServerSession: async () => null,
      getSessionForGate: async () => null,
    }),
    "@/lib/onboarding-facts": () => ({
      getOnboardingFacts: async () => {
        calls.push("getOnboardingFacts");
        return onboardingFacts;
      },
      wizardInProgress: () => false,
    }),
    "@/lib/security/gate": () => ({
      readGateDecision: async (session: { user: { id: string }; session: { id: string } }) => {
        calls.push(`gate:${session.user.id}:${session.session.id}`);
        return gateDecision;
      },
      gateFor: async () => gateDecision,
    }),
    "@openbookings/demo": () => ({
      ensureDemoMembership: async () => calls.push("ensureDemoMembership"),
      isTestingMode: () => true,
    }),
  },
  ["@/lib/auth"],
);

const { proxy, config } = await import("./proxy");
const { passkeyGateDecision } = await import("@openbookings/auth/passkey-gate");
const { gateReturnPath, passkeyGateRedirect } = await import("./lib/security/gate-redirect");

const HOST = "business.openbookings.co";

function post(path: string, headers: Record<string, string>) {
  return new NextRequest(`https://${HOST}${path}`, {
    method: "POST",
    headers: { host: HOST, cookie: "__Host-ob-host.session_token=abc", ...headers },
  });
}

describe("business proxy: CSRF on /api", () => {
  beforeEach(() => {
    calls.length = 0;
  });

  test("a same-site POST from a sibling subdomain is refused before anything runs", async () => {
    const res = await proxy(post("/api/threads/t-1/messages", { "sec-fetch-site": "same-site", origin: "https://cdn.openbookings.co" }));
    expect(res.status).toBe(403);
    expect(calls).toEqual([]);
  });

  test("a same-origin API request passes straight through: no session lookup, no onboarding or demo work", async () => {
    const res = await proxy(post("/api/upload/presign", { "sec-fetch-site": "same-origin", origin: `https://${HOST}` }));
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(calls).toEqual([]);
  });

  test("a cookie-less app request (Apps API v1) is never refused, whatever its origin headers", async () => {
    for (const [method, path] of [["POST", "/api/apps/v1/ari"], ["PUT", "/api/apps/v1/bookings/b-1/delivery"]] as const) {
      const res = await proxy(
        new NextRequest(`https://${HOST}${path}`, { method, headers: { host: HOST, authorization: `Bearer obk_${"a".repeat(40)}` } }),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get("x-middleware-next")).toBe("1");
    }
    expect(calls).toEqual([]);
  });

  test("the matcher covers /api, except better-auth", () => {
    const matches = (path: string) => config.matcher.some((source) => pathToRegexp(source).test(path));
    for (const path of ["/api/threads", "/api/threads/t-1/messages", "/api/support/tickets", "/api/upload/confirm", "/api/stripe/account-link", "/api/realtime/token", "/dashboard/listings"]) {
      expect(matches(path)).toBe(true);
    }
    for (const path of ["/api/auth/callback/apple", "/api/auth/sign-in/email", "/"]) {
      expect(matches(path)).toBe(false);
    }
  });

  test("the Host Agreement needs a sign-in; the Privacy notice for hosts is public", () => {
    const matches = (path: string) => config.matcher.some((source) => pathToRegexp(source).test(path));
    for (const path of ["/legal/host-agreement", "/legal/host-agreement/v/1.6"]) {
      expect(matches(path)).toBe(true);
    }
    for (const path of ["/legal/host-privacy", "/legal/host-privacy/v/2026-12-12"]) {
      expect(matches(path)).toBe(false);
    }
  });

  test("the signer's page needs no sign-in: its token is the key", () => {
    const matches = (path: string) => config.matcher.some((source) => pathToRegexp(source).test(path));
    for (const path of ["/sign/x", "/sign/abc-DEF_123"]) {
      expect(matches(path)).toBe(false);
    }
  });
});

describe("business proxy: the passkey gate", () => {
  const SESSION = {
    user: { id: "u-1", account_type: "business" },
    session: { id: "s-1", portal: "host" },
  };

  beforeEach(() => {
    calls.length = 0;
    currentSession = SESSION;
    onboardingFacts = { hasCompletedOrg: true, hasDemoMembership: true };
    gateDecision = "allow";
  });

  const get = (path: string) => new NextRequest(`https://${HOST}${path}`, { headers: { host: HOST } });
  const location = (res: Response) => {
    const to = res.headers.get("location");
    if (!to) return null;
    const url = new URL(to);
    return { path: url.pathname, next: url.searchParams.get("next") };
  };

  test("confirm on /dashboard goes to the confirm page, carrying the page asked for", async () => {
    gateDecision = "confirm";
    const res = await proxy(get("/dashboard/reservations?tab=arriving"));
    expect(location(res)).toEqual({ path: "/security/confirm", next: "/dashboard/reservations?tab=arriving" });
    expect(calls).toContain("gate:u-1:s-1");
  });

  test("setup-required goes to the setup page", async () => {
    gateDecision = "setup-required";
    expect(location(await proxy(get("/dashboard")))).toEqual({ path: "/security/setup", next: "/dashboard" });
  });

  test("setup-optional on a page goes to the setup page too (the decision turns to allow once skipped)", async () => {
    gateDecision = "setup-optional";
    expect(location(await proxy(get("/dashboard/settings")))).toEqual({ path: "/security/setup", next: "/dashboard/settings" });
  });

  test("signed-out (the session row is gone, the cookie cache still has it) goes to login and clears the cookies", async () => {
    gateDecision = "signed-out";
    for (const path of ["/dashboard/reservations", "/onboarding", "/invite/inv-1", "/account"]) {
      calls.length = 0;
      const res = await proxy(get(path));
      const to = new URL(res.headers.get("location")!);
      expect(to.pathname).toBe("/login");
      expect(to.searchParams.get("redirect")).toBe(path);
      expect(res.headers.getSetCookie().some((c) => /session_token=;/.test(c) && /Max-Age=0/i.test(c))).toBe(true);
      expect(calls).not.toContain("getOnboardingFacts");
    }
  });

  test("allow passes through to the onboarding wall and the page", async () => {
    const res = await proxy(get("/dashboard"));
    expect(res.headers.get("x-middleware-next")).toBe("1");
    expect(calls).toContain("getOnboardingFacts");
  });

  test("the gate runs before the onboarding wall: a passkey holder in onboarding is sent to confirm first", async () => {
    gateDecision = "confirm";
    onboardingFacts = {};
    const res = await proxy(get("/onboarding"));
    expect(location(res)).toEqual({ path: "/security/confirm", next: "/onboarding" });
    expect(calls).not.toContain("getOnboardingFacts");
    expect(calls).not.toContain("ensureDemoMembership");
  });

  test("the gate pages and /legal are never redirected, whatever the decision", async () => {
    for (const decision of ["confirm", "setup-required", "setup-optional"]) {
      gateDecision = decision;
      for (const path of ["/security/confirm", "/security/setup", "/security/confirm?next=/dashboard", "/legal/host-agreement"]) {
        const res = await proxy(get(path));
        expect(res.headers.get("location")).toBeNull();
        expect(res.headers.get("x-middleware-next")).toBe("1");
      }
    }
    // Nothing there for the gate to decide, so it is not read.
    expect(calls.filter((c) => c.startsWith("gate:"))).toEqual([]);
  });

  test("the gate pages still need a sign-in", async () => {
    currentSession = null;
    const res = await proxy(get("/security/confirm"));
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });

  test("an invitation link: confirm and setup-required apply, the optional setup does not", async () => {
    gateDecision = "confirm";
    expect(location(await proxy(get("/invite/inv-1")))).toEqual({ path: "/security/confirm", next: "/invite/inv-1" });
    gateDecision = "setup-required";
    expect(location(await proxy(get("/invite/inv-1")))).toEqual({ path: "/security/setup", next: "/invite/inv-1" });
    gateDecision = "setup-optional";
    expect((await proxy(get("/invite/inv-1"))).headers.get("location")).toBeNull();
  });

  describe("a new account (member of no organisation)", () => {
    const newAccount = (hasPendingInvitation: boolean) =>
      passkeyGateDecision({
        sessionExists: true,
        impersonating: false,
        userHasPasskey: false,
        sessionFactorVerified: false,
        skippedSetup: false,
        memberOfCompletedOrg: false,
        anyOrgRequiresPasskey: false,
        ownerOrGmOfOrgWithoutHolder: false,
        newAccount: true,
        hasPendingInvitation,
      });

    test("without a passkey, /onboarding and /dashboard go to the setup page", async () => {
      gateDecision = newAccount(false);
      onboardingFacts = {};
      expect(location(await proxy(get("/onboarding")))).toEqual({ path: "/security/setup", next: "/onboarding" });
      expect(location(await proxy(get("/dashboard")))).toEqual({ path: "/security/setup", next: "/dashboard" });
      expect(calls).not.toContain("getOnboardingFacts");
    });

    test("with a pending invitation, /invite/<id> is not redirected", async () => {
      gateDecision = newAccount(true);
      const res = await proxy(get("/invite/inv-1"));
      expect(res.headers.get("location")).toBeNull();
      expect(res.headers.get("x-middleware-next")).toBe("1");
    });
  });

  test("account and support pages are gated like the dashboard", async () => {
    gateDecision = "confirm";
    for (const path of ["/account", "/support/tickets"]) {
      expect(location(await proxy(get(path)))?.path).toBe("/security/confirm");
    }
  });

  test("the matcher covers the gate pages", () => {
    const matches = (path: string) => config.matcher.some((source) => pathToRegexp(source).test(path));
    for (const path of ["/security/setup", "/security/confirm"]) {
      expect(matches(path)).toBe(true);
    }
  });
});

describe("returning from a gate page", () => {
  test("?next= is followed only as a same-origin relative path, like the login page's ?redirect=", () => {
    expect(gateReturnPath("/dashboard/reservations?tab=arriving")).toBe("/dashboard/reservations?tab=arriving");
    expect(gateReturnPath("/invite/inv-1")).toBe("/invite/inv-1");
    for (const bad of ["https://evil.example/x", "//evil.example", "/\\evil.example", "/.//evil.example", ["javascript", ":alert(1)"].join(""), "", null, undefined, 42]) {
      expect(gateReturnPath(bad)).toBe("/dashboard");
    }
  });

  test("a gate page is never the destination", () => {
    expect(gateReturnPath("/security/confirm")).toBe("/dashboard");
    expect(gateReturnPath("/security/setup?next=/x")).toBe("/dashboard");
    expect(gateReturnPath("/security")).toBe("/dashboard");
    expect(gateReturnPath("/securityx")).toBe("/securityx");
  });

  test("what the proxy sends as ?next= comes back unchanged", () => {
    const to = passkeyGateRedirect("confirm", { pathname: "/dashboard/rates", search: "?property=p-1&x=a%20b" });
    const next = new URL(to!, "https://x.invalid").searchParams.get("next");
    expect(gateReturnPath(next)).toBe("/dashboard/rates?property=p-1&x=a%20b");
  });
});

describe("a signed-in host on the login page", () => {
  test("a stopped session goes to the gate page with the login's target as ?next=, whatever it is", async () => {
    const { gatePageForStoppedSession } = await import("./lib/security/gate-redirect");
    expect(gatePageForStoppedSession("confirm", "/legal/host-agreement")).toBe("/security/confirm?next=%2Flegal%2Fhost-agreement");
    expect(gatePageForStoppedSession("setup-required", "/dashboard")).toBe("/security/setup?next=%2Fdashboard");
    expect(gatePageForStoppedSession("setup-optional", "/dashboard")).toBeNull();
    expect(gatePageForStoppedSession("allow", "/dashboard")).toBeNull();
    // The login page shows the form for this one itself.
    expect(gatePageForStoppedSession("signed-out", "/dashboard")).toBeNull();
  });
});
