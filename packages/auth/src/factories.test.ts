import { describe, expect, test } from "bun:test";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { createGuestAuth } from "./guest";
import { createHostAuth } from "./host";

// Constructing an instance never touches the database (pg pools connect
// lazily), so the factories can be exercised against a dead connection
// string.
const base = {
  baseURL: "http://app.localhost:3002",
  secret: "test-secret-test-secret-test-secret-1234",
  databaseUrl: "postgres://unused:unused@127.0.0.1:1/unused",
  sendMagicLink: async () => {},
  cookiePrefix: "ob-guest",
};

describe("factory plugin surface", () => {
  test("guest instance mounts no organization endpoints", () => {
    const guest = createGuestAuth(base);
    expect("createOrganization" in guest.api).toBe(false);
    expect("listOrganizations" in guest.api).toBe(false);
  });

  test("host instance mounts organization endpoints", () => {
    const host = createHostAuth({ ...base, cookiePrefix: "ob-host" });
    expect("createOrganization" in host.api).toBe(true);
    expect("listOrganizations" in host.api).toBe(true);
  });

  test("both instances mount magic link", () => {
    const guest = createGuestAuth(base);
    const host = createHostAuth({ ...base, cookiePrefix: "ob-host" });
    expect("signInMagicLink" in guest.api).toBe(true);
    expect("signInMagicLink" in host.api).toBe(true);
  });

  test("admin endpoints exist only on the host instance", () => {
    const guest = createGuestAuth(base);
    const host = createHostAuth({ ...base, cookiePrefix: "ob-host" });
    expect("impersonateUser" in host.api).toBe(true);
    expect("setRole" in host.api).toBe(true);
    expect("impersonateUser" in guest.api).toBe(false);
    expect("setRole" in guest.api).toBe(false);
  });

  test("both instances mount passkeys; two-factor exists only on the host instance", () => {
    const guest = createGuestAuth(base);
    const host = createHostAuth({ ...base, cookiePrefix: "ob-host" });
    expect("generatePasskeyRegistrationOptions" in host.api).toBe(true);
    expect("verifyTOTP" in host.api).toBe(true);
    expect("generatePasskeyRegistrationOptions" in guest.api).toBe(true);
    expect("verifyTOTP" in guest.api).toBe(false);
  });

  test("guests can change their email and delete their account", () => {
    const guest = createGuestAuth(base);
    expect("changeEmail" in guest.api).toBe(true);
    expect("deleteUser" in guest.api).toBe(true);
    expect(guest.options.user?.changeEmail?.enabled).toBe(true);
    expect(guest.options.user?.deleteUser?.enabled).toBe(true);
    expect(typeof guest.options.user?.deleteUser?.sendDeleteAccountVerification).toBe("function");
  });

  // Better Auth's own freshness gate (default 1 day since sign-in) 403s
  // /list-sessions on the security pages for any session older than that.
  // Recency is enforced by the step-up gate instead (see step-up-hooks).
  test("both instances turn off Better Auth's session freshness gate", () => {
    const guest = createGuestAuth(base);
    const host = createHostAuth({ ...base, cookiePrefix: "ob-host" });
    expect(guest.options.session?.freshAge).toBe(0);
    expect(host.options.session?.freshAge).toBe(0);
  });

  // Asserted on the route table rather than through `guest.handler`: since
  // Better Auth 1.7 the handler validates the database schema before it
  // routes, so it cannot answer at all against a dead connection string.
  test("the guest instance routes no organization or admin paths", () => {
    const paths = (auth: { api: object }) =>
      Object.values(auth.api).map((endpoint) => (endpoint as { path?: string }).path ?? "");
    const guest = paths(createGuestAuth(base));
    const host = paths(createHostAuth({ ...base, cookiePrefix: "ob-host" }));
    expect(host).toContain("/organization/list");
    expect(guest.filter((path) => /^\/(organization|admin)\//.test(path))).toEqual([]);
  });
});

describe("host social providers", () => {
  // Google credentials are still set in some deployments' env; a stale value
  // must not bring the provider back.
  const withStaleGoogle = () =>
    createHostAuth({
      ...base,
      cookiePrefix: "ob-host",
      googleClientId: "g-id",
      googleClientSecret: "g-secret",
    } as Parameters<typeof createHostAuth>[0]);

  test("the host portal has no social provider, Google included", () => {
    expect(Object.keys((withStaleGoogle().options as { socialProviders?: object }).socialProviders ?? {})).toEqual([]);
  });
});

describe("host admin plugin exposure", () => {
  const host = () => createHostAuth({ ...base, cookiePrefix: "ob-host" });

  test("the stock impersonation route is not reachable over HTTP", async () => {
    const res = await host().handler(
      new Request(`${base.baseURL}/api/auth/admin/impersonate-user`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: base.baseURL },
        body: JSON.stringify({ userId: "someone" }),
      }),
    );
    expect(res.status).toBe(404);
  });

  test("it is still callable server-side, which is how impersonateWithAudit uses it", () => {
    expect(typeof host().api.impersonateUser).toBe("function");
    expect(host().options.disabledPaths).toEqual([
      "/admin/impersonate-user",
      "/organization/leave",
      "/sign-in/magic-link",
    ]);
  });

  test("organization/leave is not reachable over HTTP", async () => {
    const res = await host().handler(
      new Request("http://business.localhost:3001/api/auth/organization/leave", {
        method: "POST",
        body: "{}",
        headers: {
          "content-type": "application/json",
          origin: "http://business.localhost:3001",
        },
      }),
    );
    expect(res.status).toBe(404);
  });
});

describe("host organization plugin", () => {
  test("hosts cannot create organizations through the plugin endpoint", () => {
    const host = createHostAuth({ ...base, cookiePrefix: "ob-host" });
    const org = host.options.plugins?.find((p) => p.id === "organization") as
      | { options?: { allowUserToCreateOrganization?: unknown } }
      | undefined;
    expect(org).toBeDefined();
    expect(org?.options?.allowUserToCreateOrganization).toBe(false);
  });
});

// The login-link routes in apps/web and apps/business are the only way to ask
// for a sign-in link: they cap mails per address and per IP and refuse the
// other portal's accounts. The plugin's own POST /sign-in/magic-link does none
// of that, so it is switched off over HTTP; the routes call it server-side.
describe("raw magic-link endpoint (GHSA-84r6-cr7m-cvh3)", () => {
  const instances = {
    guest: () => createGuestAuth(base),
    host: () => createHostAuth({ ...base, cookiePrefix: "ob-host" }),
  };

  for (const [name, make] of Object.entries(instances)) {
    test(`${name}: POST /sign-in/magic-link is not reachable over HTTP`, async () => {
      const auth = make();
      expect(auth.options.disabledPaths).toContain("/sign-in/magic-link");
      for (const path of ["/api/auth/sign-in/magic-link", "/api/auth/sign-in/magic-link/"]) {
        const res = await auth.handler(
          new Request(`${base.baseURL}${path}`, {
            method: "POST",
            headers: { "content-type": "application/json", origin: base.baseURL },
            body: JSON.stringify({ email: "victim@example.test" }),
          }),
        );
        expect(res.status).toBe(404);
      }
    });
  }

  test("the server-side call the login-link routes use still sends the link", async () => {
    const sent: string[] = [];
    const guest = createGuestAuth({ ...base, sendMagicLink: async (email) => void sent.push(email) });
    // The real guest options on an in-memory database. The account-type hooks
    // query Postgres and play no part in sending a link, so they are left out.
    const onMemory = betterAuth({
      ...guest.options,
      database: memoryAdapter({ user: [], session: [], account: [], verification: [], passkey: [] }),
      databaseHooks: undefined,
    });

    const http = await onMemory.handler(
      new Request(`${base.baseURL}/api/auth/sign-in/magic-link`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: base.baseURL },
        body: JSON.stringify({ email: "over-http@example.test" }),
      }),
    );
    expect(http.status).toBe(404);

    await onMemory.api.signInMagicLink({ body: { email: "guest@example.test" }, headers: new Headers() });
    expect(sent).toEqual(["guest@example.test"]);
  });
});

// No guest flow asks Better Auth for a plain "verify your email" mail: the
// login-link route proves the address by itself, and changing email uses the
// change-email tokens. The no-session /send-verification-email mailed such a
// link for any unverified row, and opening it marked a squatted row verified
// while the squatter's IdP link, sessions and passkeys stayed.
describe("guest email verification (GHSA-j524-cj9r-hjxv)", () => {
  test("POST /send-verification-email is not reachable over HTTP", async () => {
    const guest = createGuestAuth(base);
    expect(guest.options.disabledPaths).toContain("/send-verification-email");
    const res = await guest.handler(
      new Request(`${base.baseURL}/api/auth/send-verification-email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: base.baseURL },
        body: JSON.stringify({ email: "victim@example.test" }),
      }),
    );
    expect(res.status).toBe(404);
  });

  test("signing up never sends a plain verification mail", () => {
    expect(createGuestAuth(base).options.emailVerification?.sendOnSignUp).toBe(false);
  });

  test("the plain unverified-to-verified promotion is refused", async () => {
    // Better Auth passes the user; the refusal does not depend on who it is.
    const before = createGuestAuth(base).options.emailVerification?.beforeEmailVerification;
    expect(typeof before).toBe("function");
    await expect(before!()).rejects.toMatchObject({ statusCode: 403 });
  });
});

// Google and Apple may report an email they have not verified. Such a sign-up
// must not get a session: with one it could add a passkey to a row squatted
// on someone else's address, and the magic-link takeover cleanup does not
// remove passkeys.
describe("guest social providers (GHSA-gv93-27wp-8wff)", () => {
  test("google and apple require a verified email before issuing a session", () => {
    const guest = createGuestAuth({
      ...base,
      googleClientId: "g-id",
      googleClientSecret: "g-secret",
      appleClientId: "a-id",
      appleClientSecret: "a-secret",
    });
    const providers = guest.options.socialProviders as Record<string, { requireEmailVerification?: boolean }>;
    expect(Object.keys(providers).sort()).toEqual(["apple", "google"]);
    expect(providers.google?.requireEmailVerification).toBe(true);
    expect(providers.apple?.requireEmailVerification).toBe(true);
    // Together with sendOnSignUp: false, an unverified OAuth sign-up gets
    // neither a session nor a verification mail.
    expect(guest.options.emailVerification?.sendOnSignUp).toBe(false);
  });
});

// Google or Apple on the guest portal signs in to the guest account that
// already has the email (social-linking.ts). The host portal links nothing
// implicitly: nothing may attach a sign-in method to a host account.
describe("account linking per portal", () => {
  test("the guest instance links Google and Apple to an existing guest account", () => {
    const guest = createGuestAuth(base);
    const linking = guest.options.account?.accountLinking;
    expect(linking?.enabled).toBe(true);
    expect(linking?.disableImplicitLinking).toBe(false);
    expect(linking?.trustedProviders).toEqual([]);
    expect(typeof guest.options.user?.validateUserInfo).toBe("function");
    expect(typeof guest.options.databaseHooks?.account?.create?.after).toBe("function");
  });

  test("the host instance keeps implicit linking off", () => {
    const host = createHostAuth({ ...base, cookiePrefix: "ob-host" });
    expect(host.options.account?.accountLinking?.disableImplicitLinking).toBe(true);
  });
});
