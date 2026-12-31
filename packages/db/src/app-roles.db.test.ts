/**
 * What the app roles of 0049 may do, for the grants a later migration has to
 * give them by hand (there are no default privileges).
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrations, connectionString, describeWithDb } from "./testing/db-harness";

describeWithDb("app role grants", () => {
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

  test("ob_system can save and spend backup codes, and close a deleted review's reports", async () => {
    const { rows } = await db.query(
      `SELECT has_table_privilege('ob_system', 'host_backup_codes', 'INSERT') AS insert_codes,
              has_table_privilege('ob_system', 'host_backup_codes', 'UPDATE') AS update_codes,
              has_function_privilege('ob_system', 'app.close_deleted_review_reports(uuid, uuid, timestamptz, text)', 'EXECUTE') AS close_reports`,
    );
    expect(rows[0]).toEqual({ insert_codes: true, update_codes: true, close_reports: true });
  });
});
