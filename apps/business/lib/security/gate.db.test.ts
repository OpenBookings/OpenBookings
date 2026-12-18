import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrations, connectionString, describeWithDb } from "@openbookings/db/testing";
import { DEMO_ORG_ID } from "@openbookings/mode";
import { gateFor, orgNameRequiringPasskey, readGateDecision, readGateState } from "./gate";

/**
 * Review focus 1: a passkey sign-in counts on the very next request. Passkey
 * verification creates a NEW session and stepUp.after stamps that one
 * (packages/auth/src/host.ts, stampFactor). The gate reads the stamp from the
 * session row, so the new session is let through at once, even while the
 * cookie cache still carries the unstamped session data.
 */
describeWithDb("the passkey gate against Postgres", () => {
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
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const host = async () => {
    const id = `gate-host-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'H', $2, true, 'business')`,
      [id, `${id}@example.test`],
    );
    await db.query(
      `INSERT INTO "passkey" (id, "userId", "publicKey", "credentialID", counter, "deviceType", "backedUp", "createdAt")
       VALUES (gen_random_uuid()::text, $1, 'pk', $2, 0, 'singleDevice', false, NOW())`,
      [id, crypto.randomUUID()],
    );
    return id;
  };
  const signIn = async (userId: string, impersonatedBy: string | null = null) => {
    const id = crypto.randomUUID();
    await db.query(
      `INSERT INTO "session" (id, "userId", token, "expiresAt", "createdAt", "updatedAt", "impersonatedBy")
       VALUES ($1, $2, $1, NOW() + interval '1 day', NOW(), NOW(), $3)`,
      [id, userId, impersonatedBy],
    );
    // What the cookie cache would hand over: the session as it was created.
    return { user: { id: userId }, session: { id, lastFactorVerifiedAt: null, impersonatedBy } };
  };
  // The statement stepUp.after runs through host.ts's stampFactor.
  const stampFactor = (sessionId: string) =>
    db.query(`UPDATE "session" SET "lastVerifiedAt" = NOW(), "lastFactorVerifiedAt" = NOW() WHERE id = $1`, [sessionId]);

  test("a magic-link session of a passkey holder must confirm", async () => {
    const userId = await host();
    const magicLink = await signIn(userId);
    expect(await readGateDecision(magicLink, db)).toBe("confirm");
    expect(await gateFor(magicLink, db)).toBe("confirm");
  });

  test("the session a passkey sign-in creates is let through at once, though its cached data has no stamp", async () => {
    const userId = await host();
    const magicLink = await signIn(userId);
    expect(await gateFor(magicLink, db)).toBe("confirm");

    const passkeySession = await signIn(userId);
    await stampFactor(passkeySession.session.id);
    expect(passkeySession.session.lastFactorVerifiedAt).toBeNull();
    expect(await gateFor(passkeySession, db)).toBe("allow");
    expect(await readGateDecision(passkeySession, db)).toBe("allow");

    // The stamp is the new session's only: the magic-link one stays stopped.
    expect(await readGateDecision(magicLink, db)).toBe("confirm");
  });

  test("the session that adds a passkey stays let through: registration stamps it", async () => {
    const userId = `gate-new-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'N', $2, true, 'business')`,
      [userId, `${userId}@example.test`],
    );
    const s = await signIn(userId);
    // A new account (no organisation, no invitation) must add a passkey first.
    expect(await readGateDecision(s, db)).toBe("setup-required");
    await db.query(
      `INSERT INTO "passkey" (id, "userId", "publicKey", "credentialID", counter, "deviceType", "backedUp", "createdAt")
       VALUES (gen_random_uuid()::text, $1, 'pk', $2, 0, 'singleDevice', false, NOW())`,
      [userId, crypto.randomUUID()],
    );
    // A passkey and no stamp: what the gate would say without the stamp.
    expect(await readGateDecision(s, db)).toBe("confirm");
    // stepUp.after stamps the request's session on /passkey/verify-registration.
    await stampFactor(s.session.id);
    expect(await readGateDecision(s, db)).toBe("allow");
  });

  test("a session whose row was deleted (reset, sign out everywhere) reads as signed out, not allow", async () => {
    const userId = await host();
    const s = await signIn(userId);
    await stampFactor(s.session.id);
    expect(await readGateDecision(s, db)).toBe("allow");
    await db.query(`DELETE FROM "session" WHERE "userId" = $1`, [userId]);
    // The cookie cache would still hand `s` over; the row says otherwise.
    expect(await readGateDecision(s, db)).toBe("signed-out");
    expect(await gateFor(s, db)).toBe("signed-out");
  });

  test("an impersonation session is never stopped", async () => {
    const userId = await host();
    expect(await gateFor(await signIn(userId, "staff-user"), db)).toBe("allow");
  });

  test("a session id that belongs to another user does not carry that user's stamp: it is no session at all", async () => {
    const holder = await host();
    const other = await host();
    const stamped = await signIn(other);
    await stampFactor(stamped.session.id);
    expect(await readGateDecision({ user: { id: holder }, session: { id: stamped.session.id } }, db)).toBe("signed-out");
  });

  const orgWith = async (name: string, policy: object | null, id: string = crypto.randomUUID()) => {
    await db.query(
      `INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, $2, $1, NOW()) ON CONFLICT (id) DO NOTHING`,
      [id, name],
    );
    await db.query(
      `INSERT INTO org_profile (organization_id, legal_entity_name, onboarding_completed_at, auth_policy)
       VALUES ($1, 'Legal', NOW(), $2::jsonb)
       ON CONFLICT (organization_id) DO UPDATE SET auth_policy = $2::jsonb`,
      [id, policy ? JSON.stringify(policy) : null],
    );
    return id;
  };
  const member = (orgId: string, userId: string, role = "member") =>
    db.query(`INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt") VALUES ($1, $2, $3, $4, NOW())`, [
      crypto.randomUUID(),
      orgId,
      userId,
      role,
    ]);

  test("readGateState: the decision with the facts behind it", async () => {
    const userId = await host();
    const session = await signIn(userId);
    const state = await readGateState(session, db);
    expect(state.decision).toBe("confirm");
    expect(state.facts).toMatchObject({ userHasPasskey: true, sessionFactorVerified: false });
  });

  test("orgNameRequiringPasskey: the name of a hotel of theirs that requires passkeys, never the demo one", async () => {
    const userId = `gate-member-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'M', $2, true, 'business')`,
      [userId, `${userId}@example.test`],
    );
    expect(await orgNameRequiringPasskey(userId, db)).toBeNull();

    await member(await orgWith("Optional Hotel", { requirePasskey: false }), userId);
    await member(await orgWith("Demo", { requirePasskey: true }, DEMO_ORG_ID), userId);
    expect(await orgNameRequiringPasskey(userId, db)).toBeNull();

    await member(await orgWith("Hotel Aan de Gracht", { requirePasskey: true }), userId);
    expect(await orgNameRequiringPasskey(userId, db)).toBe("Hotel Aan de Gracht");
  });
});
