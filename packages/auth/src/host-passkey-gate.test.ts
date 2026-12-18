import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { Pool } from "pg";
import { createHostAuth } from "./host";
import type { PasskeyGateFacts } from "./passkey-gate";

/**
 * The passkey gate as createHostAuth wires it: deleting the refuseWhileGated
 * call from host.ts must fail here. passkey-gate-hook.test.ts covers the hook
 * itself on the real dispatch; this runs host.ts's own before-hook with the
 * database driver stubbed (Better Auth 1.7's handler checks the schema before
 * routing, so it cannot answer against a dead connection string; see
 * factories.test.ts).
 */

const facts = (over: Partial<PasskeyGateFacts> = {}) => ({
  sessionExists: true,
  userHasPasskey: false,
  sessionFactorVerified: false,
  skippedSetup: false,
  memberOfCompletedOrg: false,
  anyOrgRequiresPasskey: false,
  ownerOrGmOfOrgWithoutHolder: false,
  ...over,
});

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

/** Every query the auth pool sends gets the given facts row; the SQL is recorded. */
function stubPool(row: ReturnType<typeof facts>) {
  const sent: string[] = [];
  const spy = spyOn(Pool.prototype, "query").mockImplementation((async (text: unknown) => {
    sent.push(String(text));
    return { rows: [row], rowCount: 1 };
  }) as never);
  restore = () => spy.mockRestore();
  return sent;
}

async function runBeforeHook(path: string, session: { impersonatedBy?: string } = {}) {
  const auth = createHostAuth({
    baseURL: "http://business.localhost:3001",
    secret: "test-secret-test-secret-test-secret-1234",
    databaseUrl: "postgres://unused:unused@127.0.0.1:1/unused",
    sendMagicLink: async () => {},
    cookiePrefix: "ob-host",
  });
  const before = auth.options.hooks!.before! as unknown as (ctx: unknown) => Promise<unknown>;
  const context = {
    ...((await auth.$context) as object),
    session: { session: { id: "s-1", userId: "u-1", ...session }, user: { id: "u-1" } },
  };
  return before({ path, method: "GET", headers: new Headers(), query: {}, body: undefined, context }).then(
    () => null,
    (error: { statusCode?: number; body?: { code?: string } }) => ({ status: error.statusCode, code: error.body?.code }),
  );
}

describe("createHostAuth's passkey gate", () => {
  test("a passkey holder's unconfirmed session gets 403 PASSKEY_REQUIRED on /organization/list-members", async () => {
    const sent = stubPool(facts({ userHasPasskey: true }));
    expect(await runBeforeHook("/organization/list-members")).toEqual({ status: 403, code: "PASSKEY_REQUIRED" });
    expect(sent.some((sql) => sql.includes("passkey_setup_skipped_at"))).toBe(true);
  });

  test("a session whose row is gone gets 401 SESSION_ENDED, even while impersonating", async () => {
    stubPool(facts({ sessionExists: false, userHasPasskey: true, sessionFactorVerified: true }));
    expect(await runBeforeHook("/organization/list-members")).toEqual({ status: 401, code: "SESSION_ENDED" });
    expect(await runBeforeHook("/organization/list-members", { impersonatedBy: "staff-1" })).toEqual({
      status: 401,
      code: "SESSION_ENDED",
    });
  });

  test("a confirmed session passes", async () => {
    stubPool(facts({ userHasPasskey: true, sessionFactorVerified: true }));
    expect(await runBeforeHook("/organization/list-members")).toBeNull();
  });

  test("an impersonation session passes", async () => {
    stubPool(facts({ userHasPasskey: true }));
    expect(await runBeforeHook("/organization/list-members", { impersonatedBy: "staff-1" })).toBeNull();
  });

  test("an allowlisted path is not read", async () => {
    const sent = stubPool(facts({ userHasPasskey: true }));
    expect(await runBeforeHook("/passkey/list-user-passkeys")).toBeNull();
    expect(sent.some((sql) => sql.includes("passkey_setup_skipped_at"))).toBe(false);
  });
});
