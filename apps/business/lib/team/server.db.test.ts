import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrations, connectionString, describeWithDb } from "@openbookings/db/testing";
import { addSuppression } from "@openbookings/db/email-suppressions";
import { loadTeam, type TeamScope } from "./server";

/**
 * loadTeam against Postgres, through a scope whose `db` binds `$1` to the org
 * the way getOrgScopedDb does. Each test is rolled back.
 */
describeWithDb("loadTeam against Postgres", () => {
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

  const user = async () => {
    const id = `team-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'U', $2, true, 'business')`,
      [id, `${id}@example.test`],
    );
    return id;
  };
  const join = async (orgId: string, userId: string, role: string) => {
    const id = crypto.randomUUID();
    await db.query(
      `INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt") VALUES ($1, $2, $3, $4, NOW())`,
      [id, orgId, userId, role],
    );
    return id;
  };
  const passkey = (userId: string, createdAt: string) =>
    db.query(
      `INSERT INTO "passkey" (id, "userId", "publicKey", "credentialID", counter, "deviceType", "backedUp", "createdAt")
       VALUES (gen_random_uuid()::text, $1, 'pk', $2, 0, 'singleDevice', false, $3)`,
      [userId, crypto.randomUUID(), createdAt],
    );
  const scopeFor = (orgId: string, userId: string): TeamScope => ({
    userId,
    orgId,
    orgName: "O",
    role: "owner",
    canManage: true,
    db: {
      organizationId: orgId,
      memberRole: "owner",
      query: async <T,>(text: string, values: unknown[] = []) =>
        (await db.query(text, [orgId, ...values])).rows as T[],
      queryOne: async <T,>(text: string, values: unknown[] = []) =>
        ((await db.query(text, [orgId, ...values])).rows[0] ?? null) as T | null,
    },
  });

  test("an open invitation says when email to its address doesn't arrive", async () => {
    const orgId = crypto.randomUUID();
    await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'O', $1, NOW())`, [orgId]);
    const owner = await user();
    await join(orgId, owner, "owner");
    for (const email of ["bounced@example.test", "fine@example.test"]) {
      await db.query(
        `INSERT INTO "invitation" (id, "organizationId", email, role, status, "expiresAt", "createdAt", "inviterId")
         VALUES ($1, $2, $3, 'frontdesk', 'pending', now() + interval '7 days', now(), $4)`,
        [crypto.randomUUID(), orgId, email, owner],
      );
    }
    const run = async (sql: string, values: unknown[]) => (await db.query(sql, values)).rows;
    await addSuppression({ id: "s1", type: "email", value: "bounced@example.test", reason: "hard_bounce" }, run);

    const { invitations } = await loadTeam(scopeFor(orgId, owner), run);
    expect(Object.fromEntries(invitations.map((i) => [i.email, i.undelivered]))).toEqual({
      "bounced@example.test": true,
      "fine@example.test": false,
    });
  });

  test("each member says whether they have a passkey, and since when (their first one)", async () => {
    const orgId = crypto.randomUUID();
    await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'O', $1, NOW())`, [orgId]);
    const owner = await user();
    const withTwo = await user();
    const without = await user();
    await join(orgId, owner, "owner");
    const twoId = await join(orgId, withTwo, "admin");
    const withoutId = await join(orgId, without, "frontdesk");
    await passkey(withTwo, "2026-12-05T10:00:00Z");
    await passkey(withTwo, "2026-12-02T09:12:00Z");

    const team = await loadTeam(scopeFor(orgId, owner));
    const byId = new Map(team.members.map((m) => [m.memberId, m]));
    expect(team.members).toHaveLength(3);
    expect(byId.get(twoId)?.hasPasskey).toBe(true);
    expect(new Date(byId.get(twoId)!.passkeyAddedAt!).toISOString()).toBe("2026-12-02T09:12:00.000Z");
    expect(byId.get(withoutId)?.hasPasskey).toBe(false);
    expect(byId.get(withoutId)?.passkeyAddedAt).toBeNull();
  });
});
