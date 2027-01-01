/**
 * drizzle/0069_org_consent_document_url.sql: where the accepted Host
 * Agreement text was published moves from the `org.provisioned` audit row
 * into org_consent, so purging the security log after 2 years loses no
 * contract evidence.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrationsBefore, canReplayPendingMigrations, connectionString } from "./testing/db-harness";
import { pendingMigrationSql } from "./testing/pending-migrations";

const MIGRATION = "0069_org_consent_document_url.sql";
const describeBackfill = connectionString && canReplayPendingMigrations ? describe : describe.skip;

describeBackfill("0069 copies the agreement's URL from the audit log onto the acceptance", () => {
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
    await applyPendingMigrationsBefore(db, MIGRATION);
    // On a database that already has 0088, acceptances can no longer change.
    await db.query("DROP TRIGGER IF EXISTS org_consent_append_only ON org_consent");
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const org = async () => {
    const id = `test-0069-${crypto.randomUUID()}`;
    await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Org', $1, now())`, [id]);
    return id;
  };
  const consent = (orgId: string, docId: string) =>
    db.query(
      `INSERT INTO org_consent (organization_id, doc_id, signed_by_user_id, signer_full_name, signed_at)
       VALUES ($1, $2, 'u1', 'Signer', now())`,
      [orgId, docId],
    );
  const provisioned = (orgId: string, hostAgreement: unknown) =>
    db.query(
      `INSERT INTO audit_log (action, actor_user_id, organization_id, detail)
       VALUES ('org.provisioned', 'u1', $1, $2)`,
      [orgId, JSON.stringify({ slug: orgId, ...(hostAgreement ? { hostAgreement } : {}) })],
    );
  const urls = async (orgId: string) =>
    (
      await db.query<{ doc_id: string; document_url: string | null }>(
        `SELECT doc_id, document_url FROM org_consent WHERE organization_id = $1 ORDER BY doc_id`,
        [orgId],
      )
    ).rows;

  test("the acceptance of the same document gets the URL; other rows stay empty", async () => {
    const a = await org();
    await consent(a, "host-agreement@1.6");
    await consent(a, "rates-tax-inclusive@2026-11-16");
    await provisioned(a, { docId: "host-agreement@1.6", documentUrl: "https://example.test/v/1.6" });

    const b = await org();
    await consent(b, "host-agreement@1.5");
    // Provisioned before the URL was recorded.
    await provisioned(b, null);

    await db.query(pendingMigrationSql(MIGRATION));

    expect(await urls(a)).toEqual([
      { doc_id: "host-agreement@1.6", document_url: "https://example.test/v/1.6" },
      { doc_id: "rates-tax-inclusive@2026-11-16", document_url: null },
    ]);
    expect(await urls(b)).toEqual([{ doc_id: "host-agreement@1.5", document_url: null }]);
  });

  test("a URL for a different version is not copied; replaying changes nothing", async () => {
    const a = await org();
    await consent(a, "host-agreement@1.6");
    await provisioned(a, { docId: "host-agreement@1.5", documentUrl: "https://example.test/v/1.5" });

    await db.query(pendingMigrationSql(MIGRATION));
    await db.query(pendingMigrationSql(MIGRATION));

    expect(await urls(a)).toEqual([{ doc_id: "host-agreement@1.6", document_url: null }]);
  });
});
