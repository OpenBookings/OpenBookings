import { describe, expect, test } from "bun:test";
import { betterAuth } from "better-auth";
import { admin, magicLink, organization } from "better-auth/plugins";
import { createAuthMiddleware } from "better-auth/api";
import { memoryAdapter } from "better-auth/adapters/memory";
import { passkey } from "@better-auth/passkey";
import { allowedWhileGated, refuseWhileGated } from "./passkey-gate-hook";
import type { PasskeyGateFacts } from "./passkey-gate";

/**
 * The gate's Better Auth hook against the real dispatch, like
 * last-passkey.test.ts: the proxy and getServerSession keep gated sessions off
 * pages and server code, but a gated cookie can still call /api/auth directly.
 * Only the server's answer there is a control.
 */

const BASE = "http://localhost:3000";
type Row = Record<string, unknown>;

type OrgFacts = Pick<PasskeyGateFacts, "anyOrgRequiresPasskey" | "memberOfCompletedOrg" | "ownerOrGmOfOrgWithoutHolder">;

async function world(opts: { passkey?: boolean; org?: Partial<OrgFacts>; sessionGone?: boolean } = {}) {
  const db: Record<string, Row[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
    passkey: [],
    organization: [],
    member: [],
    invitation: [],
  };
  let magic = "";
  const reads: Array<{ userId: string; sessionId: string; impersonating: boolean }> = [];

  // The facts the SQL would return, read from the memory database; the org
  // facts are set per test (readPasskeyGateFacts has its own DB tests).
  const readFacts = async (input: { userId: string; sessionId: string; impersonating: boolean }): Promise<PasskeyGateFacts> => {
    reads.push(input);
    const session = db.session.find((s) => s.id === input.sessionId && s.userId === input.userId);
    return {
      sessionExists: session !== undefined && !opts.sessionGone,
      impersonating: input.impersonating,
      userHasPasskey: db.passkey.some((p) => p.userId === input.userId),
      sessionFactorVerified: session?.lastFactorVerifiedAt != null,
      skippedSetup: false,
      memberOfCompletedOrg: false,
      anyOrgRequiresPasskey: false,
      ownerOrGmOfOrgWithoutHolder: false,
      newAccount: false,
      hasPendingInvitation: false,
      ...opts.org,
    };
  };

  const auth = betterAuth({
    baseURL: BASE,
    secret: "x".repeat(40),
    database: memoryAdapter(db),
    rateLimit: { enabled: false },
    session: {
      additionalFields: {
        lastFactorVerifiedAt: { type: "date", required: false, input: false },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => refuseWhileGated(ctx, readFacts)),
    },
    plugins: [
      magicLink({ sendMagicLink: async ({ url }) => void (magic = url) }),
      passkey({ rpID: "localhost", rpName: "t", origin: BASE }),
      organization(),
      admin(),
    ],
  });

  await auth.handler(
    new Request(`${BASE}/api/auth/sign-in/magic-link`, {
      method: "POST",
      headers: { origin: BASE, "content-type": "application/json" },
      body: JSON.stringify({ email: "host@example.com" }),
    }),
  );
  const signedIn = await auth.handler(new Request(magic, { redirect: "manual" }));
  const cookie = signedIn.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

  const userId = db.user[0]!.id as string;
  if (opts.passkey) {
    db.passkey.push({
      id: "pk-0",
      userId,
      name: "Key",
      publicKey: "k",
      credentialID: "cred-0",
      counter: 0,
      deviceType: "singleDevice",
      backedUp: false,
      createdAt: new Date(),
    });
  }

  const call = async (method: "GET" | "POST", path: string, withCookie = true) => {
    const res = await auth.handler(
      new Request(`${BASE}/api/auth${path}`, {
        method,
        headers: {
          ...(withCookie ? { cookie } : {}),
          origin: BASE,
          ...(method === "POST" ? { "content-type": "application/json" } : {}),
        },
        body: method === "POST" ? "{}" : undefined,
      }),
    );
    const json = (await res.clone().json().catch(() => null)) as { code?: string } | null;
    return { status: res.status, code: json?.code ?? null };
  };

  const session = () => db.session[0]!;
  return { db, call, session, reads };
}

describe("a gated session at Better Auth", () => {
  test("a magic-link session of a passkey holder, not yet confirmed, is refused outside the allowlist", async () => {
    const { call } = await world({ passkey: true });
    expect(await call("GET", "/organization/list-members")).toEqual({ status: 403, code: "PASSKEY_REQUIRED" });
    expect(await call("POST", "/organization/set-active")).toEqual({ status: 403, code: "PASSKEY_REQUIRED" });
  });

  test("it cannot rename or delete passkeys", async () => {
    const { call } = await world({ passkey: true });
    expect(await call("POST", "/passkey/delete-passkey")).toEqual({ status: 403, code: "PASSKEY_REQUIRED" });
    expect(await call("POST", "/passkey/update-passkey")).toEqual({ status: 403, code: "PASSKEY_REQUIRED" });
  });

  test("the allowlist is exact for passkeys, a prefix only for sign-in", () => {
    for (const path of [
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
      "/sign-in/passkey",
      "/sign-in/social",
    ]) {
      expect(allowedWhileGated(path)).toBe(true);
    }
    for (const path of ["/passkey/delete-passkey", "/passkey/update-passkey", "/passkey/", "/two-factor/enable", "/list-sessions", "/organization/list-members"]) {
      expect(allowedWhileGated(path)).toBe(false);
    }
  });

  test("it can still read its session, list and use passkeys, and sign out", async () => {
    const { call } = await world({ passkey: true });
    expect((await call("GET", "/passkey/list-user-passkeys")).status).toBe(200);
    expect((await call("GET", "/get-session")).status).toBe(200);
    expect((await call("POST", "/sign-out")).status).toBe(200);
  });

  test("a passkey holder's session stamped by a factor check passes", async () => {
    const { call, session } = await world({ passkey: true });
    session().lastFactorVerifiedAt = new Date();
    const res = await call("GET", "/organization/list-members");
    expect(res.code).not.toBe("PASSKEY_REQUIRED");
  });

  test("setup-required (the team requires passkeys, the member has none) is refused too", async () => {
    const { call } = await world({ org: { anyOrgRequiresPasskey: true } });
    expect(await call("GET", "/organization/list-members")).toEqual({ status: 403, code: "PASSKEY_REQUIRED" });
    expect((await call("GET", "/passkey/list-user-passkeys")).status).toBe(200);
  });

  test("setup-optional and allow are not refused: only the pages ask for setup", async () => {
    for (const org of [{ memberOfCompletedOrg: true }, {}]) {
      const { call } = await world({ org });
      expect((await call("GET", "/organization/list-members")).code).not.toBe("PASSKEY_REQUIRED");
    }
  });

  test("an impersonation session is never gated, and the hook says so to the fact read", async () => {
    const { call, session, reads } = await world({ passkey: true });
    session().impersonatedBy = "staff-1";
    expect((await call("GET", "/organization/list-members")).code).not.toBe("PASSKEY_REQUIRED");
    expect(reads.at(-1)?.impersonating).toBe(true);
  });

  test("the fact read gets the verified session's ids", async () => {
    const { call, session, reads } = await world({ passkey: true });
    await call("GET", "/organization/list-members");
    expect(reads.at(-1)).toEqual({ userId: session().userId as string, sessionId: session().id as string, impersonating: false });
  });

  test("without a session nothing is read, and the endpoint answers for itself", async () => {
    const { call, reads } = await world({ passkey: true });
    const res = await call("GET", "/organization/list-members", false);
    expect(res.code).not.toBe("PASSKEY_REQUIRED");
    expect(reads).toEqual([]);
  });

  test("a session whose row is gone is refused as signed out, not let through", async () => {
    // Better Auth's cookie cache still hands the session over for up to 60 s;
    // the facts read (the session row) says it was deleted.
    const { call } = await world({ passkey: true, sessionGone: true });
    expect(await call("GET", "/organization/list-members")).toEqual({ status: 401, code: "SESSION_ENDED" });
    expect(await call("POST", "/organization/set-active")).toEqual({ status: 401, code: "SESSION_ENDED" });
  });

  test("allowlisted paths are not read at all", async () => {
    const { call, reads } = await world({ passkey: true });
    await call("GET", "/get-session");
    await call("GET", "/passkey/list-user-passkeys");
    expect(reads).toEqual([]);
  });
});
