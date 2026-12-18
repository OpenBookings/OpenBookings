import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrations } from "@openbookings/db/testing";
import { stampSessionFactor } from "./step-up-hooks";

const connectionString = process.env.DATABASE_URL;
const describeWithDb = connectionString ? describe : describe.skip;

/**
 * The stamp the step-up hooks run after a passkey registration or a right
 * authenticator / backup code (host.ts's store). An impersonation session
 * must never get it, or staff could pass step-up with a host's code.
 */
describeWithDb("stampSessionFactor", () => {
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

  const session = async (impersonatedBy: string | null) => {
    const userId = `stamp-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'U', $2, true, 'business')`,
      [userId, `${userId}@example.test`],
    );
    const id = crypto.randomUUID();
    await db.query(
      `INSERT INTO "session" (id, "userId", token, "expiresAt", "createdAt", "updatedAt", "impersonatedBy")
       VALUES ($1, $2, $1, NOW() + interval '1 day', NOW(), NOW(), $3)`,
      [id, userId, impersonatedBy],
    );
    return id;
  };
  const clocks = async (id: string) =>
    (await db.query(`SELECT "lastVerifiedAt", "lastFactorVerifiedAt" FROM "session" WHERE id = $1`, [id])).rows[0] as {
      lastVerifiedAt: Date | null;
      lastFactorVerifiedAt: Date | null;
    };

  test("stamps both clocks on the host's own session", async () => {
    const id = await session(null);
    expect(await stampSessionFactor(db, id)).toBe(true);
    const row = await clocks(id);
    expect(row.lastVerifiedAt).not.toBeNull();
    expect(row.lastFactorVerifiedAt).not.toBeNull();
  });

  test("never stamps an impersonation session", async () => {
    const id = await session("staff-user");
    expect(await stampSessionFactor(db, id)).toBe(false);
    expect(await clocks(id)).toEqual({ lastVerifiedAt: null, lastFactorVerifiedAt: null });
  });

  test("a session that is gone stamps nothing", async () => {
    expect(await stampSessionFactor(db, crypto.randomUUID())).toBe(false);
  });
});
