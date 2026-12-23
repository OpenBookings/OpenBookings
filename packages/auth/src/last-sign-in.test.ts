import { describe, expect, test } from "bun:test";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { lastLoginMethod, magicLink } from "better-auth/plugins";
import { createGuestAuth } from "./guest";
import { createHostAuth } from "./host";
import { LAST_SIGN_IN_COOKIE, LAST_SIGN_IN_DAYS, lastSignInOptions, toSignInMethod } from "./last-sign-in";

const base = {
  baseURL: "http://app.localhost:3002",
  secret: "test-secret-test-secret-test-secret-1234",
  databaseUrl: "postgres://unused:unused@127.0.0.1:1/unused",
  sendMagicLink: async () => {},
  cookiePrefix: "ob-guest",
};

describe("last used sign-in method", () => {
  test("both portals remember it, in the cookie only", () => {
    for (const auth of [createGuestAuth(base), createHostAuth({ ...base, cookiePrefix: "ob-host" })]) {
      const plugin = auth.options.plugins.find((p) => p.id === "last-login-method");
      expect(plugin?.options).toEqual(lastSignInOptions);
      expect(plugin && "schema" in plugin ? plugin.schema : undefined).toBeUndefined();
    }
  });

  test("an opened sign-in link sets it; a failed one does not", async () => {
    let token = "";
    const auth = betterAuth({
      baseURL: base.baseURL,
      secret: base.secret,
      database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
      plugins: [
        magicLink({ sendMagicLink: async (link) => void (token = link.token) }),
        lastLoginMethod(lastSignInOptions),
      ],
    });
    const open = async (t: string) =>
      (await auth.handler(new Request(`${base.baseURL}/api/auth/magic-link/verify?token=${t}`))).headers
        .getSetCookie()
        .find((c) => c.startsWith(`${LAST_SIGN_IN_COOKIE}=`));

    expect(await open("wrong")).toBeUndefined();
    await auth.api.signInMagicLink({ body: { email: "guest@example.test" }, headers: new Headers() });
    const cookie = await open(token);
    expect(cookie).toStartWith(`${LAST_SIGN_IN_COOKIE}=magic-link;`);
    expect(cookie).toContain(`Max-Age=${LAST_SIGN_IN_DAYS * 86400}`);
    expect(cookie).not.toMatch(/HttpOnly/i);
  });

  test("only methods the cards show are recognised", () => {
    expect(toSignInMethod("google")).toBe("google");
    expect(toSignInMethod("magic-link")).toBe("magic-link");
    expect(toSignInMethod("email")).toBeNull();
    expect(toSignInMethod(null)).toBeNull();
  });
});
