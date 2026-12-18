import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Client } from "pg";
import {
  applyPendingMigrations,
  connectionString,
  describeWithDb,
  ensureCommittedMigrations,
  seedGuest,
} from "@openbookings/db/testing";
import { MAX_FACTOR_FAILURES } from "@openbookings/auth/step-up-hooks";
import {
  backupCodeStatus,
  consumeBackupCode,
  insertFirstBackupCodes,
  lockBackupCodes,
  replaceBackupCodes,
  type Transact,
  unusedBackupCodeCount,
  verifyBackupCodeForSession,
} from "./backup-codes";
import { regenerateBackupCodesFor } from "./actions-core";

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
  /** The transaction of the success path, as a savepoint inside the test's own transaction. */
  const savepoint: Transact = async (fn) => {
    await db.query("SAVEPOINT tx");
    try {
      const result = await fn(db);
      await db.query("RELEASE SAVEPOINT tx");
      return result;
    } catch (error) {
      await db.query("ROLLBACK TO SAVEPOINT tx");
      throw error;
    }
  };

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
    expect(await verifyBackupCodeForSession({ userId: user, sessionId }, code!, db, savepoint)).toEqual({ ok: true });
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
    expect(await verifyBackupCodeForSession({ userId: user, sessionId }, "aaaa-bbbb-cccc-dddd", db, savepoint)).toEqual({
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

  test("a right code whose session can't be stamped keeps nothing: the code still works", async () => {
    const user = await seedGuest(db);
    const [code] = await replaceBackupCodes(user, db);
    const used = () =>
      count(`SELECT count(*)::text AS n FROM audit_log WHERE action = 'auth.backup-code-used' AND actor_user_id = $1`, [user]);
    const failed = () =>
      count(`SELECT count(*)::text AS n FROM audit_log WHERE action = 'auth.factor-failed' AND actor_user_id = $1`, [user]);

    // The session row is gone (signed out meanwhile): the stamp updates nothing.
    expect(await verifyBackupCodeForSession({ userId: user, sessionId: crypto.randomUUID() }, code!, db, savepoint)).toEqual({
      ok: false,
      reason: "signed-out",
    });
    expect(await unusedBackupCodeCount(user, db)).toBe(10);
    expect(await used()).toBe(0);
    // A right code is not a wrong try.
    expect(await failed()).toBe(0);

    // An impersonation session is never stamped either.
    const imp = await seedSession(user);
    await db.query(`UPDATE session SET "impersonatedBy" = 'staff' WHERE id = $1`, [imp]);
    expect(await verifyBackupCodeForSession({ userId: user, sessionId: imp }, code!, db, savepoint)).toEqual({
      ok: false,
      reason: "signed-out",
    });
    expect(await unusedBackupCodeCount(user, db)).toBe(10);

    // The same code then works on a real session.
    const sessionId = await seedSession(user);
    expect(await verifyBackupCodeForSession({ userId: user, sessionId }, code!, db, savepoint)).toEqual({ ok: true });
    expect(await unusedBackupCodeCount(user, db)).toBe(9);
    expect(await used()).toBe(1);
  });

  test("after five wrong codes even the right one is refused", async () => {
    const user = await seedGuest(db);
    const sessionId = await seedSession(user);
    const [code] = await replaceBackupCodes(user, db);
    for (let i = 0; i < MAX_FACTOR_FAILURES; i++) {
      expect(await verifyBackupCodeForSession({ userId: user, sessionId }, "aaaa-bbbb-cccc-dddd", db, savepoint)).toEqual({
        ok: false,
        reason: "wrong",
      });
    }
    expect(await verifyBackupCodeForSession({ userId: user, sessionId }, code!, db, savepoint)).toEqual({ ok: false, reason: "locked" });
    expect(await unusedBackupCodeCount(user, db)).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// Two connections replacing at once: needs committed rows, which it deletes.
// ---------------------------------------------------------------------------

async function backupCodesCommitted(): Promise<boolean> {
  if (!connectionString || !(await ensureCommittedMigrations())) return false;
  const c = new Client({ connectionString: process.env.DATABASE_URL_DIRECT ?? connectionString });
  await c.connect();
  try {
    return (await c.query(`SELECT to_regclass('public.host_backup_codes') IS NOT NULL AS ok`)).rows[0]!.ok === true;
  } finally {
    await c.end();
  }
}

const describeCommitting = (await backupCodesCommitted()) ? describeWithDb : describe.skip;

describeCommitting("host backup codes replaced from two connections", () => {
  const url = process.env.DATABASE_URL_DIRECT ?? connectionString;
  const clients: Client[] = [];
  const userId = `test-codes-race-${crypto.randomUUID()}`;

  beforeAll(async () => {
    for (let i = 0; i < 3; i++) {
      const c = new Client({ connectionString: url });
      await c.connect();
      clients.push(c);
    }
    await clients[0]!.query(
      `INSERT INTO "user" (id, first_name, last_name, email, "emailVerified", account_type)
       VALUES ($1, 'Test', 'Host', $2, true, 'business')`,
      [userId, `${userId}@example.test`],
    );
  });
  afterAll(async () => {
    await clients[0]?.query(`DELETE FROM audit_log WHERE actor_user_id = $1`, [userId]);
    await clients[0]?.query(`DELETE FROM "session" WHERE "userId" = $1`, [userId]);
    await clients[0]?.query(`DELETE FROM "passkey" WHERE "userId" = $1`, [userId]);
    await clients[0]?.query(`DELETE FROM host_backup_codes WHERE user_id = $1`, [userId]);
    await clients[0]?.query(`DELETE FROM "user" WHERE id = $1`, [userId]);
    await Promise.all(clients.map((c) => c.end()));
  });

  test("two overlapping replacements leave exactly ten codes, all from the later set", async () => {
    const [setup, a, b] = clients as [Client, Client, Client];
    const bPid = ((await b.query(`SELECT pg_backend_pid() AS pid`)).rows[0] as { pid: number }).pid;
    await a.query("BEGIN");
    await b.query("BEGIN");
    try {
      const first = await replaceBackupCodes(userId, a);
      // b starts while a's set is uncommitted, and has to wait for it.
      const secondP = replaceBackupCodes(userId, b);
      for (let i = 0; i < 100; i++) {
        const { rows } = await setup.query(`SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1`, [bPid]);
        if ((rows[0] as { wait_event_type: string | null } | undefined)?.wait_event_type === "Lock") break;
        await Bun.sleep(20);
      }
      await a.query("COMMIT");
      const second = await secondP;
      await b.query("COMMIT");

      const hashes = (await setup.query(`SELECT count(*)::int AS n FROM host_backup_codes WHERE user_id = $1`, [userId]))
        .rows[0] as { n: number };
      expect(hashes.n).toBe(10);
      expect(await consumeBackupCode(userId, first[0]!, setup)).toBe(false);
      expect(await consumeBackupCode(userId, first[9]!, setup)).toBe(false);
      expect(await consumeBackupCode(userId, second[0]!, setup)).toBe(true);
      expect(await unusedBackupCodeCount(userId, setup)).toBe(9);
    } finally {
      await a.query("ROLLBACK").catch(() => {});
      await b.query("ROLLBACK").catch(() => {});
    }
  });

  /** Wait until `pid` is waiting on a lock. */
  const waitForLock = async (setup: Client, pid: number) => {
    for (let i = 0; i < 100; i++) {
      const { rows } = await setup.query(`SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1`, [pid]);
      if ((rows[0] as { wait_event_type: string | null } | undefined)?.wait_event_type === "Lock") return;
      await Bun.sleep(20);
    }
  };

  test("new codes queued behind a passkey reset see the reset and are refused: no codes without a passkey", async () => {
    const [setup, a, b] = clients as [Client, Client, Client];
    await setup.query(
      `INSERT INTO "passkey" (id, "userId", "publicKey", "credentialID", counter, "deviceType", "backedUp", "createdAt")
       VALUES (gen_random_uuid()::text, $1, 'pk', $2, 0, 'singleDevice', false, NOW())`,
      [userId, crypto.randomUUID()],
    );
    const sessionId = crypto.randomUUID();
    await setup.query(
      `INSERT INTO "session" (id, "userId", token, "expiresAt", "createdAt", "updatedAt", "lastFactorVerifiedAt")
       VALUES ($1, $2, $1, NOW() + interval '1 day', NOW(), NOW(), NOW())`,
      [sessionId, userId],
    );
    const bPid = ((await b.query(`SELECT pg_backend_pid() AS pid`)).rows[0] as { pid: number }).pid;
    await a.query("BEGIN");
    await b.query("BEGIN");
    try {
      // The reset's writes, behind the codes' lock as resetMemberPasskeysFor does them.
      await lockBackupCodes(userId, a);
      await a.query(`DELETE FROM "passkey" WHERE "userId" = $1`, [userId]);
      await a.query(`DELETE FROM host_backup_codes WHERE user_id = $1`, [userId]);
      await a.query(`DELETE FROM "session" WHERE "userId" = $1`, [userId]);

      const regenerated = regenerateBackupCodesFor(b, { userId, sessionId });
      await waitForLock(setup, bPid);
      await a.query("COMMIT");
      expect(await regenerated).toMatchObject({ code: "PASSKEY_FIRST" });
      await b.query("COMMIT");
      expect(await unusedBackupCodeCount(userId, setup)).toBe(0);
    } finally {
      await a.query("ROLLBACK").catch(() => {});
      await b.query("ROLLBACK").catch(() => {});
    }
  });
});
