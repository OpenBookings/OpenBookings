/**
 * drizzle/0072_host_onboarding_cleanup.sql: the onboarding scratchpad of
 * wizards that finished before completion started deleting it, and the empty
 * rows of members of completed organisations, are deleted; their agreement
 * records are archived first; wizards in progress are left alone.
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

const MIGRATION = "0072_host_onboarding_cleanup.sql";
/** A data migration: its fixtures must exist before it runs, so it is tested only where it can be replayed (locally). */
const testReplay = canReplayPendingMigrations ? test : test.skip;

describeWithDb("0072 host onboarding cleanup", () => {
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

  const migrate = () => db.query(pendingMigrationSql(MIGRATION));

  async function user(): Promise<string> {
    const id = `test-0072-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type)
       VALUES ($1, 'Test Host', $2, true, 'business'::account_type)`,
      [id, `${id}@example.test`],
    );
    return id;
  }

  /** An organisation that completed onboarding, with `stripe` as its account. */
  async function completedOrg(stripe: string | null, member?: string): Promise<string> {
    const id = `test-0072-${crypto.randomUUID()}`;
    await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Org', $1, now())`, [id]);
    await db.query(
      `INSERT INTO org_profile (organization_id, legal_entity_name, stripe_account_id, onboarding_completed_at)
       VALUES ($1, 'Org', $2, now())`,
      [id, stripe],
    );
    if (member) {
      await db.query(
        `INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt") VALUES (gen_random_uuid()::text, $1, $2, 'owner', now())`,
        [id, member],
      );
    }
    return id;
  }

  const wizard = (userId: string, stepData: object) =>
    db.query(`INSERT INTO host_onboarding (user_id, step_data) VALUES ($1, $2)`, [userId, JSON.stringify(stepData)]);
  const hasRow = async (userId: string) =>
    (await db.query(`SELECT 1 FROM host_onboarding WHERE user_id = $1`, [userId])).rowCount === 1;
  const archives = async (userId: string) =>
    (
      await db.query<{ organization_id: string; detail: unknown }>(
        `SELECT organization_id, detail FROM audit_log WHERE action = 'onboarding.scratchpad-archived' AND actor_user_id = $1`,
        [userId],
      )
    ).rows;
  const acct = () => `acct_test0072${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;

  const hostAgreement = { signedAt: "2026-11-20T10:00:00.000Z", signerIp: "203.0.113.7", docId: "host-agreement@1.5" };
  const partnerAgreement = { signedAt: "2026-10-01T10:00:00.000Z", signerIp: "203.0.113.7" };

  testReplay("a finished wizard: its agreement records are archived on its organisation, then the row goes", async () => {
    const u = await user();
    const stripe = acct();
    const org = await completedOrg(stripe, u);
    await wizard(u, {
      "core-info-text": { displayName: "Villa" },
      "legal-n-boring": { legalCompanyName: "Villa BV", fullName: "Jane", hostAgreement, partnerAgreement },
      stripe_account_id: stripe,
    });

    await migrate();

    expect(await hasRow(u)).toBe(false);
    // The agreement records only: no company or property data.
    expect(await archives(u)).toEqual([
      { organization_id: org, detail: { "legal-n-boring": { hostAgreement, partnerAgreement } } },
    ]);
  });

  testReplay("an old row with only a Partner Agreement click is archived too", async () => {
    const u = await user();
    const stripe = acct();
    await completedOrg(stripe, u);
    await wizard(u, { "legal-n-boring": { partnerAgreement }, stripe_account_id: stripe });

    await migrate();

    expect(await hasRow(u)).toBe(false);
    expect((await archives(u)).map((a) => a.detail)).toEqual([{ "legal-n-boring": { partnerAgreement } }]);
  });

  testReplay("a finished wizard without agreement records is deleted without an archive", async () => {
    const u = await user();
    const stripe = acct();
    await completedOrg(stripe, u);
    await wizard(u, { "core-info-text": { displayName: "Villa" }, stripe_account_id: stripe });

    await migrate();

    expect(await hasRow(u)).toBe(false);
    expect(await archives(u)).toEqual([]);
  });

  testReplay("an empty row of a member of a completed organisation (the old test data) is deleted", async () => {
    const u = await user();
    await completedOrg(null, u);
    await wizard(u, {});

    await migrate();

    expect(await hasRow(u)).toBe(false);
    expect(await archives(u)).toEqual([]);
  });

  testReplay("a wizard in progress is left alone, also when its user is a member of another organisation", async () => {
    const member = await user();
    await completedOrg(acct(), member);
    const ownAccount = acct();
    await wizard(member, {
      company: { legalName: "Second Hotel BV" },
      "legal-n-boring": { hostAgreement },
      stripe_account_id: ownAccount,
    });
    const fresh = await user();
    await wizard(fresh, {});

    await migrate();

    expect(await hasRow(member)).toBe(true);
    expect(await hasRow(fresh)).toBe(true);
    expect(await archives(member)).toEqual([]);
  });

  testReplay("a replay changes nothing", async () => {
    const u = await user();
    const stripe = acct();
    await completedOrg(stripe, u);
    await wizard(u, { "legal-n-boring": { hostAgreement }, stripe_account_id: stripe });

    await migrate();
    await migrate();

    expect(await archives(u)).toHaveLength(1);
  });
});
