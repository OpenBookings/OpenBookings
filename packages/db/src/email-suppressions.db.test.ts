/** email_suppressions (0081) on Postgres. Each test is rolled back; skipped without DATABASE_URL. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import {
  addSuppression,
  forgetSuppressedEmail,
  removeSuppression,
  replaceSuppressions,
  suppressedEmails,
  type Suppression,
} from "./email-suppressions";
import { applyPendingMigrations, connectionString, describeWithDb } from "./testing/db-harness";

describeWithDb("email suppressions against Postgres", () => {
  let db: Client;
  const run = async (sql: string, values: unknown[]) => (await db.query(sql, values)).rows;
  const block = (id: string, value: string, type: Suppression["type"] = "email"): Suppression => ({ id, type, value, reason: "hard_bounce" });
  const blocked = async (...emails: string[]) => [...(await suppressedEmails(emails, run))];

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

  test("finds a blocked address whatever its case, and no other at that domain", async () => {
    await addSuppression(block("s1", "Jan@Example.test"), run);
    expect(await blocked("jan@example.test", "JAN@example.test", "piet@example.test")).toEqual(["jan@example.test", "JAN@example.test"]);
    expect(await blocked()).toEqual([]);
  });

  test("a blocked domain or extension blocks every address on it", async () => {
    await addSuppression(block("s1", "example.test", "domain"), run);
    await addSuppression(block("s2", ".co.zz", "extension"), run);
    await addSuppression(block("s3", "yy", "extension"), run);
    expect(await blocked("a@example.test", "a@hotel.co.zz", "a@hotel.zz", "a@hotel.yy", "a@yy.test")).toEqual([
      "a@example.test",
      "a@hotel.co.zz",
      "a@hotel.yy",
    ]);
  });

  test("the address itself is never stored", async () => {
    await addSuppression(block("s1", "jan@example.test"), run);
    const { rows } = await db.query(`SELECT * FROM email_suppressions WHERE suppression_id = 's1'`);
    expect(Object.keys(rows[0]).sort()).toEqual(["created_at", "reason", "suppression_id", "value_hash"]);
    expect(JSON.stringify(rows)).not.toContain("jan");
  });

  test("the same block twice is one row; lifting one of two leaves the address blocked", async () => {
    await addSuppression(block("s1", "jan@example.test"), run);
    await addSuppression(block("s1", "jan@example.test"), run);
    await addSuppression(block("s2", "jan@example.test"), run);
    await removeSuppression("s1", run);
    expect(await blocked("jan@example.test")).toEqual(["jan@example.test"]);
    await removeSuppression("s2", run);
    expect(await blocked("jan@example.test")).toEqual([]);
  });

  test("forgetting an address leaves its domain's block", async () => {
    await addSuppression(block("s1", "jan@example.test"), run);
    await addSuppression(block("s2", "example.test", "domain"), run);
    await forgetSuppressedEmail("Jan@example.test", run);
    expect((await db.query(`SELECT suppression_id FROM email_suppressions WHERE suppression_id IN ('s1', 's2')`)).rows).toEqual([
      { suppression_id: "s2" },
    ]);
  });

  test("an import drops lifted blocks, but not one the webhook added meanwhile", async () => {
    await addSuppression(block("lifted", "old@example.test"), run);
    await addSuppression(block("kept", "kept@example.test"), run);
    await db.query(`UPDATE email_suppressions SET created_at = now() - interval '1 day'`);
    await addSuppression(block("webhook", "just-now@example.test"), run);
    const listedAt = new Date(Date.now() - 3_600_000);
    await replaceSuppressions([block("kept", "kept@example.test"), block("new", "new@example.test")], listedAt, run);
    expect(await blocked("old@example.test", "kept@example.test", "just-now@example.test", "new@example.test")).toEqual([
      "kept@example.test",
      "just-now@example.test",
      "new@example.test",
    ]);
  });
});
