import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Client } from "pg";
import { DEMO_ORG_ID } from "@openbookings/mode";
import { applyPendingMigrations } from "@openbookings/db/testing";
import { readPasskeyGateFacts } from "./passkey-gate";

const connectionString = process.env.DATABASE_URL;
const describeWithDb = connectionString ? describe : describe.skip;

describeWithDb("readPasskeyGateFacts", () => {
  let db: Client;
  beforeAll(async () => {
    db = new Client({ connectionString });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    await db.query("BEGIN");
    await applyPendingMigrations(db);
  });
  afterEach(() => db.query("ROLLBACK"));

  const query = async <T>(text: string, values: unknown[]) => (await db.query(text, values)).rows as T[];

  const user = async (tag: string) => {
    const id = `gate-${tag}-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'U', $2, true, 'business')`,
      [id, `${id}@example.test`],
    );
    return id;
  };
  const session = async (userId: string, verified = false) => {
    const id = crypto.randomUUID();
    await db.query(
      `INSERT INTO "session" (id, "userId", token, "expiresAt", "createdAt", "updatedAt", "lastFactorVerifiedAt")
       VALUES ($1, $2, $1, NOW() + interval '1 day', NOW(), NOW(), $3)`,
      [id, userId, verified ? new Date() : null],
    );
    return id;
  };
  const org = async (opts: { completed?: boolean; requires?: boolean; id?: string } = {}) => {
    const id = opts.id ?? crypto.randomUUID();
    await db.query(
      `INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'O', $1, NOW()) ON CONFLICT (id) DO NOTHING`,
      [id],
    );
    await db.query(
      `INSERT INTO org_profile (organization_id, legal_entity_name, onboarding_completed_at, auth_policy)
       VALUES ($1, 'Legal', $2, $3::jsonb)
       ON CONFLICT (organization_id) DO UPDATE SET onboarding_completed_at = EXCLUDED.onboarding_completed_at, auth_policy = EXCLUDED.auth_policy`,
      [id, opts.completed === false ? null : new Date(), JSON.stringify(opts.requires ? { requirePasskey: true } : {})],
    );
    return id;
  };
  const join = (orgId: string, userId: string, role: string) =>
    db.query(
      `INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt") VALUES (gen_random_uuid()::text, $1, $2, $3, NOW())`,
      [orgId, userId, role],
    );
  const passkey = (userId: string) =>
    db.query(
      `INSERT INTO "passkey" (id, "userId", "publicKey", "credentialID", counter, "deviceType", "backedUp", "createdAt")
       VALUES (gen_random_uuid()::text, $1, 'pk', $2, 0, 'singleDevice', false, NOW())`,
      [userId, crypto.randomUUID()],
    );
  const read = (userId: string, sessionId: string, impersonating = false) =>
    readPasskeyGateFacts(query, { userId, sessionId, impersonating });

  test("member of org A (requires) and org B (doesn't) → anyOrgRequiresPasskey", async () => {
    const u = await user("any");
    const s = await session(u);
    const a = await org({ requires: true });
    const b = await org();
    await join(a, u, "frontdesk");
    await join(b, u, "frontdesk");
    const f = await read(u, s);
    expect(f.anyOrgRequiresPasskey).toBe(true);
    expect(f.memberOfCompletedOrg).toBe(true);
    expect(f.userHasPasskey).toBe(false);
    expect(f.sessionFactorVerified).toBe(false);
    expect(f.skippedSetup).toBe(false);
    expect(f.impersonating).toBe(false);
  });

  test("demo org with requirePasskey only → false everywhere", async () => {
    const u = await user("demo");
    const s = await session(u);
    await org({ requires: true, id: DEMO_ORG_ID });
    await join(DEMO_ORG_ID, u, "owner");
    const f = await read(u, s);
    expect(f.anyOrgRequiresPasskey).toBe(false);
    expect(f.memberOfCompletedOrg).toBe(false);
    expect(f.ownerOrGmOfOrgWithoutHolder).toBe(false);
  });

  test("owner of a completed org where only a reservations member has a passkey → ownerOrGmOfOrgWithoutHolder", async () => {
    const owner = await user("owner");
    const res = await user("res");
    const s = await session(owner);
    const o = await org();
    await join(o, owner, "owner");
    await join(o, res, "reservations");
    await passkey(res);
    expect((await read(owner, s)).ownerOrGmOfOrgWithoutHolder).toBe(true);

    // once an owner/admin has a passkey, the org has a holder
    await passkey(owner);
    expect((await read(owner, s)).ownerOrGmOfOrgWithoutHolder).toBe(false);
  });

  test("demo org requiring passkeys plus a real completed org that doesn't → anyOrgRequiresPasskey false, memberOfCompletedOrg true", async () => {
    const u = await user("demo-real");
    const s = await session(u);
    await org({ requires: true, id: DEMO_ORG_ID });
    const real = await org();
    await join(DEMO_ORG_ID, u, "owner");
    await join(real, u, "frontdesk");
    const f = await read(u, s);
    expect(f.anyOrgRequiresPasskey).toBe(false);
    expect(f.memberOfCompletedOrg).toBe(true);
  });

  test("owner of the demo org and of a real org with a holder (another owner) → ownerOrGmOfOrgWithoutHolder false", async () => {
    const u = await user("demo-holder");
    const other = await user("other-owner");
    const s = await session(u);
    await org({ id: DEMO_ORG_ID });
    const real = await org();
    await join(DEMO_ORG_ID, u, "owner");
    await join(real, u, "owner");
    await join(real, other, "owner");
    await passkey(other);
    expect((await read(u, s)).ownerOrGmOfOrgWithoutHolder).toBe(false);
  });

  test("a non-owner member is never ownerOrGmOfOrgWithoutHolder", async () => {
    const owner = await user("o2");
    const res = await user("r2");
    const s = await session(res);
    const o = await org();
    await join(o, owner, "owner");
    await join(o, res, "reservations");
    expect((await read(res, s)).ownerOrGmOfOrgWithoutHolder).toBe(false);
  });

  test("owner of an org still onboarding → not flagged, not memberOfCompletedOrg", async () => {
    const u = await user("onb");
    const s = await session(u);
    const o = await org({ completed: false });
    await join(o, u, "owner");
    const f = await read(u, s);
    expect(f.ownerOrGmOfOrgWithoutHolder).toBe(false);
    expect(f.memberOfCompletedOrg).toBe(false);
  });

  test("session with lastFactorVerifiedAt → sessionFactorVerified; passkey and skip flags", async () => {
    const u = await user("sess");
    const s = await session(u, true);
    await passkey(u);
    await db.query(`UPDATE "user" SET passkey_setup_skipped_at = NOW() WHERE id = $1`, [u]);
    const f = await read(u, s, true);
    expect(f.sessionFactorVerified).toBe(true);
    expect(f.userHasPasskey).toBe(true);
    expect(f.skippedSetup).toBe(true);
    expect(f.impersonating).toBe(true);
  });

  test("unknown user/session → all false, so the session reads as signed out", async () => {
    const f = await read("nope", "nope");
    expect(f).toEqual({
      sessionExists: false,
      impersonating: false,
      userHasPasskey: false,
      sessionFactorVerified: false,
      skippedSetup: false,
      memberOfCompletedOrg: false,
      anyOrgRequiresPasskey: false,
      ownerOrGmOfOrgWithoutHolder: false,
      newAccount: false,
      hasPendingInvitation: false,
    });
  });

  test("sessionExists: the user's own live session row; not deleted, expired or another user's", async () => {
    const u = await user("exists");
    const other = await user("exists-other");
    const s = await session(u);
    expect((await read(u, s)).sessionExists).toBe(true);
    expect((await read(other, s)).sessionExists).toBe(false);

    const expired = await session(u);
    await db.query(`UPDATE "session" SET "expiresAt" = NOW() - interval '1 minute' WHERE id = $1`, [expired]);
    expect((await read(u, expired)).sessionExists).toBe(false);

    // A passkey reset or "sign out everywhere" deletes the row; the cookie cache may still carry it.
    await passkey(u);
    await db.query(`DELETE FROM "session" WHERE "userId" = $1`, [u]);
    const f = await read(u, s);
    expect(f.sessionExists).toBe(false);
    expect(f.userHasPasskey).toBe(true);
  });

  test("an impersonation session is a row like any other: it exists", async () => {
    const u = await user("imp");
    const s = await session(u);
    await db.query(`UPDATE "session" SET "impersonatedBy" = 'staff-1' WHERE id = $1`, [s]);
    expect((await read(u, s, true)).sessionExists).toBe(true);
  });

  test("comma-joined roles: an 'admin,finance' member counts as owner/GM, for themself and as a holder", async () => {
    const gm = await user("gm-csv");
    const s = await session(gm);
    const o = await org();
    await join(o, gm, "admin,finance");
    expect((await read(gm, s)).ownerOrGmOfOrgWithoutHolder).toBe(true);

    // Another owner, without a passkey, sees the 'admin,finance' GM with a passkey as the holder.
    const owner = await user("owner-csv");
    const os = await session(owner);
    await join(o, owner, "owner");
    expect((await read(owner, os)).ownerOrGmOfOrgWithoutHolder).toBe(true);
    await passkey(gm);
    expect((await read(owner, os)).ownerOrGmOfOrgWithoutHolder).toBe(false);
  });

  describe("newAccount and hasPendingInvitation", () => {
    test("an invitation to the demo organisation never counts", async () => {
      const u = await user("inv-demo");
      await org({ id: DEMO_ORG_ID });
      await db.query(
        `INSERT INTO "invitation" (id, "organizationId", email, role, status, "expiresAt", "inviterId")
         VALUES (gen_random_uuid()::text, $1, $2, 'frontdesk', 'pending', NOW() + interval '1 day', $3)`,
        [DEMO_ORG_ID, `${u}@example.test`, u],
      );
      expect((await read(u, await session(u))).hasPendingInvitation).toBe(false);
    });

    const invite = (orgId: string, email: string, status: string, expiresInMs: number) =>
      db.query(
        `INSERT INTO "invitation" (id, "organizationId", email, role, status, "expiresAt", "inviterId")
         VALUES (gen_random_uuid()::text, $1, $2, 'frontdesk', $3, $4, (SELECT id FROM "user" LIMIT 1))`,
        [orgId, email, status, new Date(Date.now() + expiresInMs)],
      );
    const emailOf = async (userId: string) =>
      (await db.query(`SELECT email FROM "user" WHERE id = $1`, [userId])).rows[0].email as string;

    test("newAccount: true in no org and in the demo org only; false in a real org", async () => {
      const none = await user("new-none");
      const demoOnly = await user("new-demo");
      const member = await user("new-member");
      await org({ id: DEMO_ORG_ID });
      await join(DEMO_ORG_ID, demoOnly, "owner");
      await join(await org({ completed: false }), member, "owner");
      expect((await read(none, await session(none))).newAccount).toBe(true);
      expect((await read(demoOnly, await session(demoOnly))).newAccount).toBe(true);
      expect((await read(member, await session(member))).newAccount).toBe(false);
    });

    test("hasPendingInvitation: pending and unexpired, any email case; not expired, accepted or someone else's", async () => {
      const u = await user("inv");
      const s = await session(u);
      const o = await org();
      const email = await emailOf(u);
      expect((await read(u, s)).hasPendingInvitation).toBe(false);

      await invite(o, email.toUpperCase(), "accepted", 86_400_000);
      await invite(o, email, "pending", -1000);
      await invite(o, "someone-else@example.test", "pending", 86_400_000);
      expect((await read(u, s)).hasPendingInvitation).toBe(false);

      await invite(o, email.toUpperCase(), "pending", 86_400_000);
      expect((await read(u, s)).hasPendingInvitation).toBe(true);
    });
  });
});
