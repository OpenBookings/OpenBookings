import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrations, connectionString, describeWithDb, seedGuest } from "@openbookings/db/testing";
import { MAX_FACTOR_FAILURES } from "@openbookings/auth/step-up-hooks";
import {
  backupCodeStatus,
  consumeBackupCode,
  insertFirstBackupCodes,
  replaceBackupCodes,
  unusedBackupCodeCount,
  verifyBackupCodeForSession,
} from "./backup-codes";

describeWithDb("host backup codes against Postgres", () => {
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

  const seedSession = async (userId: string): Promise<string> => {
    const id = `test-session-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO session (id, "userId", token, "expiresAt", "createdAt", "updatedAt")
       VALUES ($1, $2, $1, now() + interval '1 day', now(), now())`,
      [id, userId],
    );
    return id;
  };
  const count = async (sql: string, values: unknown[]) =>
    Number(((await db.query(sql, values)).rows[0] as { n: string }).n);

  test("replacing twice leaves exactly ten rows and the first set no longer verifies", async () => {
    const user = await seedGuest(db);
    const first = await replaceBackupCodes(user, db);
    const second = await replaceBackupCodes(user, db);
    expect(first).toHaveLength(10);
    expect(second).toHaveLength(10);
    expect(await count(`SELECT count(*)::text AS n FROM host_backup_codes WHERE user_id = $1`, [user])).toBe(10);
    expect(await unusedBackupCodeCount(user, db)).toBe(10);
    expect(await consumeBackupCode(user, first[0]!, db)).toBe(false);
    expect(await consumeBackupCode(user, second[0]!, db)).toBe(true);
    expect(await unusedBackupCodeCount(user, db)).toBe(9);
  });

  const savedAt = async (userId: string) =>
    ((await db.query(`SELECT backup_codes_saved_at FROM "user" WHERE id = $1`, [userId])).rows[0] as {
      backup_codes_saved_at: Date | null;
    }).backup_codes_saved_at;

  test("a new set is not saved yet: replacing or a first issue clears backup_codes_saved_at", async () => {
    const user = await seedGuest(db);
    await db.query(`UPDATE "user" SET backup_codes_saved_at = now() WHERE id = $1`, [user]);
    expect(await insertFirstBackupCodes(user, db)).toHaveLength(10);
    expect(await savedAt(user)).toBeNull();

    await db.query(`UPDATE "user" SET backup_codes_saved_at = now() WHERE id = $1`, [user]);
    // A refused first issue (codes exist) leaves the mark of the set they have.
    expect(await insertFirstBackupCodes(user, db)).toBeNull();
    expect(await savedAt(user)).toBeInstanceOf(Date);

    await replaceBackupCodes(user, db);
    expect(await savedAt(user)).toBeNull();
  });

  test("backupCodeStatus: none yet, then the set's size, unused count, when it was made and whether it was saved", async () => {
    const user = await seedGuest(db);
    expect(await backupCodeStatus(user, db)).toEqual({ unused: 0, total: 0, madeAt: null, savedAt: null });

    const [code] = await replaceBackupCodes(user, db);
    await consumeBackupCode(user, code!, db);
    const fresh = await backupCodeStatus(user, db);
    expect(fresh).toMatchObject({ unused: 9, total: 10, savedAt: null });
    expect(Number.isNaN(new Date(fresh.madeAt!).getTime())).toBe(false);

    await db.query(`UPDATE "user" SET backup_codes_saved_at = now() WHERE id = $1`, [user]);
    const ticked = await backupCodeStatus(user, db);
    expect(Number.isNaN(new Date(ticked.savedAt!).getTime())).toBe(false);
  });

  test("a code is consumed once, however it is typed", async () => {
    const user = await seedGuest(db);
    const [code] = await replaceBackupCodes(user, db);
    expect(await consumeBackupCode(user, code!.toUpperCase().replaceAll("-", " "), db)).toBe(true);
    expect(await consumeBackupCode(user, code!, db)).toBe(false);
  });

  test("two parallel consumes of the same code: exactly one wins", async () => {
    const user = await seedGuest(db);
    const [code] = await replaceBackupCodes(user, db);
    // One client queues both statements; the single UPDATE ... RETURNING is what makes only one win.
    const results = await Promise.all([consumeBackupCode(user, code!, db), consumeBackupCode(user, code!, db)]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  test("a right code stamps both clocks on the session and is audited", async () => {
    const user = await seedGuest(db);
    const sessionId = await seedSession(user);
    const [code] = await replaceBackupCodes(user, db);
    expect(await verifyBackupCodeForSession({ userId: user, sessionId }, code!, db)).toEqual({ ok: true });
    const row = (await db.query(`SELECT "lastVerifiedAt", "lastFactorVerifiedAt" FROM session WHERE id = $1`, [sessionId]))
      .rows[0] as { lastVerifiedAt: Date | null; lastFactorVerifiedAt: Date | null };
    expect(row.lastVerifiedAt).not.toBeNull();
    expect(row.lastFactorVerifiedAt).not.toBeNull();
    expect(
      await count(`SELECT count(*)::text AS n FROM audit_log WHERE action = 'auth.backup-code-used' AND actor_user_id = $1`, [user]),
    ).toBe(1);
  });

  test("a wrong code is recorded and stamps nothing", async () => {
    const user = await seedGuest(db);
    const sessionId = await seedSession(user);
    await replaceBackupCodes(user, db);
    expect(await verifyBackupCodeForSession({ userId: user, sessionId }, "aaaa-bbbb-cccc-dddd", db)).toEqual({
      ok: false,
      reason: "wrong",
    });
    const row = (await db.query(`SELECT "lastVerifiedAt", "lastFactorVerifiedAt" FROM session WHERE id = $1`, [sessionId]))
      .rows[0] as { lastVerifiedAt: Date | null; lastFactorVerifiedAt: Date | null };
    expect(row.lastVerifiedAt).toBeNull();
    expect(row.lastFactorVerifiedAt).toBeNull();
    expect(
      await count(`SELECT count(*)::text AS n FROM audit_log WHERE action = 'auth.factor-failed' AND actor_user_id = $1`, [user]),
    ).toBe(1);
  });

  test("after five wrong codes even the right one is refused", async () => {
    const user = await seedGuest(db);
    const sessionId = await seedSession(user);
    const [code] = await replaceBackupCodes(user, db);
    for (let i = 0; i < MAX_FACTOR_FAILURES; i++) {
      expect(await verifyBackupCodeForSession({ userId: user, sessionId }, "aaaa-bbbb-cccc-dddd", db)).toEqual({
        ok: false,
        reason: "wrong",
      });
    }
    expect(await verifyBackupCodeForSession({ userId: user, sessionId }, code!, db)).toEqual({ ok: false, reason: "locked" });
    expect(await unusedBackupCodeCount(user, db)).toBe(10);
  });
});
