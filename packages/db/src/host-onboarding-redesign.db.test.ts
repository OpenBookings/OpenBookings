/**
 * drizzle/0071_host_onboarding_redesign.sql: what the new host onboarding
 * stores. The company's tax number (org_profile.tin), who accepted the Host
 * Agreement and how (org_consent.signer_email, signed_via), the hotel's
 * declared room count and whether its cancellation tier was chosen, and the
 * requests a host sends to someone else to accept the agreement for them.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import {
  applyPendingMigrationsBefore,
  canReplayPendingMigrations,
  connectionString,
  describeWithDb,
} from "./testing/db-harness";
import { pendingMigrationSql } from "./testing/pending-migrations";

const MIGRATION = "0071_host_onboarding_redesign.sql";
/**
 * Locally every test replays the migrations up to this one and then runs it
 * itself, so the backfill can be tested on rows written before it. CI applies
 * every pending migration once up front: the schema tests still run there,
 * the replay and backfill tests skip.
 */
const testReplay = canReplayPendingMigrations ? test : test.skip;

describeWithDb("0071 host onboarding redesign", () => {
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
    if (canReplayPendingMigrations) await applyPendingMigrationsBefore(db, MIGRATION);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  /** Run this migration (in CI it already ran). */
  const migrate = async () => {
    if (canReplayPendingMigrations) await db.query(pendingMigrationSql(MIGRATION));
  };

  /** Run `sql` in a savepoint and return its error message, or null when it succeeded. */
  async function failure(sql: string, values: unknown[] = []): Promise<string | null> {
    await db.query("SAVEPOINT attempt");
    try {
      await db.query(sql, values);
      await db.query("RELEASE SAVEPOINT attempt");
      return null;
    } catch (error) {
      await db.query("ROLLBACK TO SAVEPOINT attempt");
      return (error as Error).message;
    }
  }

  async function user(): Promise<string> {
    const id = `test-0071-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type)
       VALUES ($1, 'Test Host', $2, true, 'business'::account_type)`,
      [id, `${id}@example.test`],
    );
    return id;
  }

  async function org(): Promise<string> {
    const id = `test-0071-${crypto.randomUUID()}`;
    await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Org', $1, now())`, [id]);
    return id;
  }

  async function property(createdAt: string): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO properties (name, slug, address_line_1, city, country, timezone, location,
                               check_in_time, check_out_time, created_at)
       VALUES ('Test Hotel', $1, 'Street 1', 'Amsterdam', 'NL', 'Europe/Amsterdam',
               ST_GeogFromText('POINT(4.9 52.37)'), '15:00', '11:00', $2)
       RETURNING id`,
      [`test-0071-${crypto.randomUUID()}`, createdAt],
    );
    return rows[0]!.id;
  }

  const signRequest = (userId: string, tokenHash: string, expiresAt = "now() + interval '14 days'") =>
    db.query(
      `INSERT INTO host_agreement_sign_requests
         (requested_by_user_id, signer_name, signer_role, signer_email, legal_company_name, doc_id, token_hash, expires_at)
       VALUES ($1, 'Anna de Vries', 'Director', 'anna@example.test', 'Hotel BV', 'host-agreement@1.6', $2, ${expiresAt})`,
      [userId, tokenHash],
    );
  const hash = () => new Bun.CryptoHasher("sha256").update(crypto.randomUUID()).digest("hex");

  const columns = async (table: string) =>
    (
      await db.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
        [table],
      )
    ).rows.map((r) => r.column_name);

  testReplay("adds the columns and the sign-request table, and replays without error", async () => {
    await migrate();
    await migrate();

    expect(await columns("org_profile")).toContain("tin");
    expect(await columns("org_consent")).toEqual(expect.arrayContaining(["signer_email", "signed_via", "document_url"]));
    expect(await columns("properties")).toEqual(
      expect.arrayContaining(["declared_room_count", "cancellation_tier_set_at"]),
    );
    expect(await columns("host_agreement_sign_requests")).toEqual(
      expect.arrayContaining([
        "id",
        "requested_by_user_id",
        "signer_name",
        "signer_role",
        "signer_email",
        "legal_company_name",
        "doc_id",
        "token_hash",
        "created_at",
        "last_sent_at",
        "expires_at",
      ]),
    );
  });

  test("a hotel needs at least one room, and an acceptance is signed by the host or through a link", async () => {
    await migrate();
    const p = await property("2026-12-01T00:00:00Z");
    expect(await failure(`UPDATE properties SET declared_room_count = 0 WHERE id = $1`, [p])).toMatch(/check/i);
    expect(await failure(`UPDATE properties SET declared_room_count = 24 WHERE id = $1`, [p])).toBeNull();

    const o = await org();
    const consent = (signedVia: string | null) =>
      failure(
        `INSERT INTO org_consent (organization_id, doc_id, signed_by_user_id, signer_full_name, signed_at, signer_email, signed_via)
         VALUES ($1, 'host-agreement@1.6', 'u1', 'Signer', now(), 'signer@example.test', $2)`,
        [o, signedVia],
      );
    expect(await consent("fax")).toMatch(/check/i);
    expect(await consent("self")).toBeNull();
    expect(await consent("link")).toBeNull();
    // Acceptances recorded before this migration have neither.
    expect(await consent(null)).toBeNull();
  });

  testReplay("properties created before the cut-off count as having chosen their cancellation tier", async () => {
    const before = await property("2026-11-01T10:00:00Z");
    const after = await property("2027-01-15T10:00:00Z");
    await migrate();
    // A replay doesn't move a tier the host has since chosen again.
    await db.query(`UPDATE properties SET cancellation_tier_set_at = '2026-12-20T00:00:00Z' WHERE id = $1`, [before]);
    await migrate();

    const { rows } = await db.query<{ id: string; set_at: string | null }>(
      `SELECT id, cancellation_tier_set_at::text AS set_at FROM properties WHERE id = ANY($1::uuid[])`,
      [[before, after]],
    );
    const setAt = Object.fromEntries(rows.map((r) => [r.id, r.set_at]));
    expect(setAt[before]).toStartWith("2026-12-20");
    expect(setAt[after]).toBeNull();
  });

  testReplay("the backfill copies created_at", async () => {
    const before = await property("2026-11-01T10:00:00Z");
    await migrate();
    const { rows } = await db.query<{ same: boolean }>(
      `SELECT cancellation_tier_set_at = created_at AS same FROM properties WHERE id = $1`,
      [before],
    );
    expect(rows[0]!.same).toBe(true);
  });

  test("one open request per host, each token once, with bounded signer details", async () => {
    await migrate();
    const host = await user();
    const token = hash();
    await signRequest(host, token);
    expect(await failure(
      `INSERT INTO host_agreement_sign_requests
         (requested_by_user_id, signer_name, signer_role, signer_email, legal_company_name, doc_id, token_hash, expires_at)
       VALUES ($1, 'B', 'Director', 'b@example.test', 'Hotel BV', 'host-agreement@1.6', $2, now() + interval '14 days')`,
      [host, hash()],
    )).toMatch(/unique|duplicate/i);

    const other = await user();
    expect(await failure(
      `INSERT INTO host_agreement_sign_requests
         (requested_by_user_id, signer_name, signer_role, signer_email, legal_company_name, doc_id, token_hash, expires_at)
       VALUES ($1, 'B', 'Director', 'b@example.test', 'Hotel BV', 'host-agreement@1.6', $2, now() + interval '14 days')`,
      [other, token],
    )).toMatch(/unique|duplicate/i);

    expect(await failure(
      `INSERT INTO host_agreement_sign_requests
         (requested_by_user_id, signer_name, signer_role, signer_email, legal_company_name, doc_id, token_hash, expires_at)
       VALUES ($1, $2, 'Director', 'b@example.test', 'Hotel BV', 'host-agreement@1.6', $3, now() + interval '14 days')`,
      [other, "x".repeat(201), hash()],
    )).toMatch(/check/i);
    expect(await failure(
      `INSERT INTO host_agreement_sign_requests
         (requested_by_user_id, signer_name, signer_role, signer_email, legal_company_name, doc_id, token_hash, expires_at)
       VALUES ($1, 'B', 'Director', $2, 'Hotel BV', 'host-agreement@1.6', $3, now() + interval '14 days')`,
      [other, `${"x".repeat(310)}@example.test`, hash()],
    )).toMatch(/check/i);
    // The raw token is never stored: only its sha256, as hex.
    expect(await failure(
      `INSERT INTO host_agreement_sign_requests
         (requested_by_user_id, signer_name, signer_role, signer_email, legal_company_name, doc_id, token_hash, expires_at)
       VALUES ($1, 'B', 'Director', 'b@example.test', 'Hotel BV', 'host-agreement@1.6', 'raw-token', now() + interval '14 days')`,
      [other],
    )).toMatch(/check/i);
  });

  test("a request goes when the host's account is deleted", async () => {
    await migrate();
    const host = await user();
    await signRequest(host, hash());
    await db.query(`DELETE FROM "user" WHERE id = $1`, [host]);
    const { rows } = await db.query(`SELECT 1 FROM host_agreement_sign_requests WHERE requested_by_user_id = $1`, [host]);
    expect(rows).toEqual([]);
  });

  // ── The app roles (0049) ────────────────────────────────────────────────

  /** What 0049 sets up for the app roles that a schema dump may lack. Rolled back with the rest. */
  const grantAppRoles = () =>
    db.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ob_business') THEN CREATE ROLE ob_business; END IF;
      GRANT ob_app TO ob_business;
      EXECUTE format('GRANT ob_business TO %I WITH INHERIT FALSE, SET TRUE', current_user);
      GRANT USAGE ON SCHEMA public, app TO ob_app;
      GRANT EXECUTE ON FUNCTION app.user_id() TO ob_app;
    END $$`);

  /** Run `fn` as the business app for one user. On an error the caller rolls back to a savepoint, which undoes both settings. */
  async function asBusiness<T>(userId: string, fn: () => Promise<T>): Promise<T> {
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
    await db.query(`SET LOCAL ROLE ob_business`);
    const result = await fn();
    await db.query("RESET ROLE");
    await db.query(`SELECT set_config('app.user_id', '', true)`);
    return result;
  }

  test("as the business app, a host sees only their own requests, and nobody's when signed out", async () => {
    await grantAppRoles();
    await migrate();
    const mine = await user();
    const theirs = await user();
    await signRequest(mine, hash());
    await signRequest(theirs, hash());

    const seen = (userId: string) =>
      asBusiness(userId, async () =>
        (
          await db.query<{ requested_by_user_id: string }>(
            `SELECT requested_by_user_id FROM host_agreement_sign_requests WHERE requested_by_user_id = ANY($1::text[])`,
            [[mine, theirs]],
          )
        ).rows.map((r) => r.requested_by_user_id),
      );
    expect(await seen(mine)).toEqual([mine]);
    expect(await seen("")).toEqual([]);

    // Nor can a host write a request in someone else's name.
    const stranger = await user();
    await db.query("SAVEPOINT as_app");
    await expect(
      asBusiness(mine, () =>
        db.query(
          `INSERT INTO host_agreement_sign_requests
             (requested_by_user_id, signer_name, signer_role, signer_email, legal_company_name, doc_id, token_hash, expires_at)
           VALUES ($1, 'B', 'Director', 'b@example.test', 'Hotel BV', 'host-agreement@1.6', $2, now() + interval '14 days')`,
          [stranger, hash()],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
    await db.query("ROLLBACK TO SAVEPOINT as_app");
  });

  test("as the business app, an acceptance can't be changed after the fact", async () => {
    await grantAppRoles();
    await migrate();
    const o = await org();
    const host = await user();
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO org_consent (organization_id, doc_id, signed_by_user_id, signer_full_name, signed_at, signer_email, signed_via)
       VALUES ($1, 'host-agreement@1.6', $2, 'Signer', now(), 'signer@example.test', 'self') RETURNING id`,
      [o, host],
    );
    await db.query("SAVEPOINT as_app");
    await expect(
      asBusiness(host, () => db.query(`UPDATE org_consent SET signed_via = 'link' WHERE id = $1`, [rows[0]!.id])),
    ).rejects.toThrow(/permission denied/);
    await db.query("ROLLBACK TO SAVEPOINT as_app");
  });
});
