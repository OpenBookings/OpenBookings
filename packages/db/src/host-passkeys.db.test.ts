import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import {
  applyPendingMigrationsBefore,
  canReplayPendingMigrations,
  connectionString,
  describeWithDb,
  seedGuest,
} from "./testing/db-harness";
import { pendingMigrationSql } from "./testing/pending-migrations";

const FILE = "0076_host_passkeys.sql";
const GOOGLE_PICTURE = "https://lh3.googleusercontent.com/a/photo=s96-c";

// Migration 0076 deletes Google sign-in links of hosts, so the test writes
// rows in the old shape and runs the file itself. CI applies it up front.
describeWithDb("0076 host passkeys migration against Postgres", () => {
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
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const seedHost = async (): Promise<string> => {
    const id = `test-host-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, first_name, last_name, email, "emailVerified", account_type, image)
       VALUES ($1, 'Test', 'Host', $2, true, 'business'::account_type, $3)`,
      [id, `${id}@example.test`, GOOGLE_PICTURE],
    );
    return id;
  };
  const addAccount = async (userId: string, providerId: string) => {
    await db.query(
      `INSERT INTO account (id, "accountId", "providerId", "userId", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, $4, now(), now())`,
      [crypto.randomUUID(), `acc-${crypto.randomUUID()}`, providerId, userId],
    );
  };
  const providers = async (userId: string): Promise<string[]> =>
    (await db.query(`SELECT "providerId" FROM account WHERE "userId" = $1 ORDER BY 1`, [userId])).rows.map(
      (r: { providerId: string }) => r.providerId,
    );

  test.skipIf(!canReplayPendingMigrations)("removes the Google link and picture of hosts only", async () => {
    await applyPendingMigrationsBefore(db, FILE);
    const host = await seedHost();
    await addAccount(host, "google");
    await addAccount(host, "credential");
    const guest = await seedGuest(db);
    await db.query(`UPDATE "user" SET image = $2 WHERE id = $1`, [guest, GOOGLE_PICTURE]);
    await addAccount(guest, "google");

    await db.query(pendingMigrationSql(FILE));

    expect(await providers(host)).toEqual(["credential"]);
    expect(await providers(guest)).toEqual(["google"]);
    const images = (
      await db.query(`SELECT id, image FROM "user" WHERE id = ANY($1)`, [[host, guest]])
    ).rows as { id: string; image: string | null }[];
    expect(images.find((r) => r.id === host)?.image).toBeNull();
    expect(images.find((r) => r.id === guest)?.image).toBe(GOOGLE_PICTURE);

    // Replaying is harmless.
    await db.query(pendingMigrationSql(FILE));
    expect(await providers(host)).toEqual(["credential"]);
  });

  test("backup codes: one row per hash, duplicates refused; skip and saved columns start empty", async () => {
    await db.query(pendingMigrationSql(FILE));
    const host = await seedHost();
    const row = (
      await db.query(
        `INSERT INTO host_backup_codes (user_id, code_hash) VALUES ($1, 'h1') RETURNING id, used_at, created_at`,
        [host],
      )
    ).rows[0];
    expect(row.id).toBeTruthy();
    expect(row.used_at).toBeNull();
    expect(row.created_at).toBeInstanceOf(Date);

    await db.query("SAVEPOINT dup");
    await expect(
      db.query(`INSERT INTO host_backup_codes (user_id, code_hash) VALUES ($1, 'h1')`, [host]),
    ).rejects.toThrow(/duplicate key/);
    await db.query("ROLLBACK TO SAVEPOINT dup");
    await db.query(`INSERT INTO host_backup_codes (user_id, code_hash) VALUES ($1, 'h2')`, [host]);

    const flags = (
      await db.query(`SELECT passkey_setup_skipped_at, backup_codes_saved_at FROM "user" WHERE id = $1`, [host])
    ).rows[0];
    expect(flags.passkey_setup_skipped_at).toBeNull();
    expect(flags.backup_codes_saved_at).toBeNull();

    // Codes go with the user.
    await db.query(`DELETE FROM "user" WHERE id = $1`, [host]);
    expect((await db.query(`SELECT 1 FROM host_backup_codes WHERE user_id = $1`, [host])).rowCount).toBe(0);
  });

  test("grants ob_app what the gate and the app need", async () => {
    await db.query(pendingMigrationSql(FILE));
    const role = await db.query(`SELECT 1 FROM pg_roles WHERE rolname = 'ob_app'`);
    if (role.rowCount === 0) return;
    const priv = async (sql: string) => (await db.query(sql)).rows[0].p as boolean;
    for (const column of ["passkey_setup_skipped_at", "backup_codes_saved_at"]) {
      for (const p of ["SELECT", "UPDATE"]) {
        expect(await priv(`SELECT has_column_privilege('ob_app', '"user"', '${column}', '${p}') AS p`)).toBe(true);
      }
    }
    expect(
      await priv(`SELECT has_table_privilege('ob_app', 'host_backup_codes', 'SELECT,INSERT,UPDATE,DELETE') AS p`),
    ).toBe(true);
  });
});
