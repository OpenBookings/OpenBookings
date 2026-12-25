import { describe, expect, test } from "bun:test";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { createGuestAuth } from "./guest";
import { createHostAuth } from "./host";
import {
  GUEST_MAGIC_LINK_CONFIRM_PATH,
  HOST_MAGIC_LINK_CONFIRM_PATH,
  confirmMagicLink,
  magicLinkConfirmTarget,
  magicLinkEmail,
  magicLinkVerifyParams,
} from "./magic-link-confirm";

/**
 * GHSA-574j-vjcf-364v: a magic link opened from outside the app (webmail, a
 * chat, another site) stops at a confirm page that names the account, instead
 * of signing the browser in straight away.
 */

const BASE = "http://app.localhost:3002";
const SECRET = "test-secret-test-secret-test-secret-1234";
type Row = Record<string, any>;

function world(kind: "guest" | "host" = "guest") {
  const db: Record<string, Row[]> = { user: [], session: [], account: [], verification: [], passkey: [] };
  const mail = { magic: "" };
  const base = {
    baseURL: BASE,
    secret: SECRET,
    databaseUrl: "postgres://unused:unused@127.0.0.1:1/unused",
    sendMagicLink: async (_email: string, url: string) => void (mail.magic = url),
  };
  const options =
    kind === "guest"
      ? createGuestAuth({
          ...base,
          cookiePrefix: "ob-guest",
          sendChangeEmailConfirmation: async () => {},
          sendVerificationEmail: async () => {},
        }).options
      : createHostAuth({ ...base, cookiePrefix: "ob-host" }).options;
  const auth = betterAuth({
    ...options,
    // Better Auth skips its callback URL check under NODE_ENV=test unless told otherwise.
    advanced: { ...options.advanced, disableOriginCheck: false },
    database: memoryAdapter(db),
    databaseHooks: undefined,
    rateLimit: { enabled: false },
  });
  const open = (url: string, site?: string) =>
    auth.handler(new Request(url, { headers: site ? { "sec-fetch-site": site } : {}, redirect: "manual" }));
  return { db, mail, auth, open };
}

async function linkFor(w: ReturnType<typeof world>, email: string) {
  await w.auth.api.signInMagicLink({ body: { email, callbackURL: "/account" }, headers: new Headers() });
  return w.mail.magic;
}

describe("magicLinkConfirmTarget", () => {
  const url = `${BASE}/api/auth/magic-link/verify?token=abc&callbackURL=%2Faccount`;

  test("a click from webmail, a chat or another site goes to the confirm page", () => {
    for (const site of ["cross-site", "same-site", "none"]) {
      expect(magicLinkConfirmTarget("/magic-link/verify", url, site, "/auth/confirm")).toBe(
        `${BASE}/auth/confirm?token=abc&callbackURL=%2Faccount`,
      );
    }
  });

  test("a click from the app's own confirm page goes through", () => {
    expect(magicLinkConfirmTarget("/magic-link/verify", url, "same-origin", "/auth/confirm")).toBeNull();
  });

  test("a request without fetch metadata goes through (server calls, old browsers)", () => {
    expect(magicLinkConfirmTarget("/magic-link/verify", url, null, "/auth/confirm")).toBeNull();
  });

  test("other paths are not touched", () => {
    expect(magicLinkConfirmTarget("/get-session", url, "cross-site", "/auth/confirm")).toBeNull();
  });
});

describe("magicLinkVerifyParams", () => {
  test("keeps only the verify parameters", () => {
    expect(
      magicLinkVerifyParams({ token: "abc", callbackURL: "/account", extra: "x", errorCallbackURL: ["/a", "/b"] }),
    ).toEqual({ token: "abc", callbackURL: "/account" });
  });

  test("no token, no link", () => {
    expect(magicLinkVerifyParams({ callbackURL: "/account" })).toBeNull();
    expect(magicLinkVerifyParams({ token: "" })).toBeNull();
  });
});

for (const kind of ["guest", "host"] as const) {
  const confirmPath = kind === "guest" ? GUEST_MAGIC_LINK_CONFIRM_PATH : HOST_MAGIC_LINK_CONFIRM_PATH;

  describe(`${kind}: magic link opened from outside the app`, () => {
    test("redirects to the confirm page without using up the link or signing in", async () => {
      const w = world(kind);
      const link = await linkFor(w, "mallory@example.test");
      const res = await w.open(link, "cross-site");
      expect(res.status).toBe(302);
      const to = new URL(res.headers.get("location")!);
      expect(to.origin + to.pathname).toBe(`${BASE}${confirmPath}`);
      expect(to.searchParams.get("token")).toBe(new URL(link).searchParams.get("token"));
      expect(res.headers.getSetCookie()).toEqual([]);
      expect(w.db.session).toHaveLength(0);
      expect(await magicLinkEmail(w.auth, to.searchParams.get("token")!)).toBe("mallory@example.test");
    });

    const press = (w: ReturnType<typeof world>, headers: Record<string, string>, body: unknown) =>
      confirmMagicLink(
        w.auth,
        new Request(`${BASE}/api/auth/login-link/confirm`, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(body),
        }),
      );
    const paramsOf = (link: string) => Object.fromEntries(new URL(link).searchParams);

    // Browsers differ in what they send from a no-referrer page.
    for (const [browser, headers] of [
      ["both headers", { "sec-fetch-site": "same-origin", origin: BASE }],
      ["Origin only", { origin: BASE }],
      ["an unexpected Sec-Fetch-Site", { "sec-fetch-site": "none", origin: BASE }],
      ["a null Origin", { "sec-fetch-site": "same-origin", origin: "null" }],
    ] as const) {
      test(`the confirm button signs in (${browser})`, async () => {
        const w = world(kind);
        const res = await press(w, headers, paramsOf(await linkFor(w, "jan@example.test")));
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ url: `${BASE}/account` });
        expect(res.headers.getSetCookie().some((c) => c.includes("session_token="))).toBe(true);
        expect(w.db.session).toHaveLength(1);
      });
    }

    test("another site can't press the button, and the link stays valid", async () => {
      const w = world(kind);
      const link = await linkFor(w, "mallory@example.test");
      for (const headers of [
        { "sec-fetch-site": "cross-site", origin: "https://evil.example" },
        { "sec-fetch-site": "same-site", origin: "http://other.localhost:3002" },
        { origin: "null" },
        {},
      ]) {
        const res = await press(w, headers as Record<string, string>, paramsOf(link));
        expect(res.status).toBe(403);
        expect(res.headers.getSetCookie()).toEqual([]);
      }
      expect(w.db.session).toHaveLength(0);
      expect(await magicLinkEmail(w.auth, new URL(link).searchParams.get("token")!)).toBe("mallory@example.test");
    });

    test("a used link goes to the error page without signing in", async () => {
      const w = world(kind);
      const params = { ...paramsOf(await linkFor(w, "jan@example.test")), errorCallbackURL: "/login" };
      await press(w, { origin: BASE }, params);
      const res = await press(w, { origin: BASE }, params);
      expect(await res.json()).toEqual({ url: `${BASE}/login?error=INVALID_TOKEN` });
      expect(w.db.session).toHaveLength(1);
    });

    test("never leads to another site", async () => {
      const w = world(kind);
      const params = { ...paramsOf(await linkFor(w, "jan@example.test")), callbackURL: "https://evil.example/" };
      const res = await press(w, { origin: BASE }, params);
      expect(res.status).toBe(403);
      expect(w.db.session).toHaveLength(0);
    });

    test("a request without a token is refused", async () => {
      expect((await press(world(kind), { origin: BASE }, { callbackURL: "/account" })).status).toBe(400);
      expect((await press(world(kind), { origin: BASE }, null)).status).toBe(400);
    });
  });
}

describe("magicLinkEmail", () => {
  test("unknown, used and expired links give null", async () => {
    const w = world();
    expect(await magicLinkEmail(w.auth, "nope")).toBeNull();
    const link = await linkFor(w, "jan@example.test");
    const token = new URL(link).searchParams.get("token")!;
    w.db.verification[0]!.expiresAt = new Date(Date.now() - 1000);
    expect(await magicLinkEmail(w.auth, token)).toBeNull();
  });
});
