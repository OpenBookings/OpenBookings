import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrations, connectionString, describeWithDb, seedGuest } from "@openbookings/db/testing";
import { getOnboardingFacts, isFormerOwner, wizardInProgress } from "./onboarding-facts";

describeWithDb("onboarding facts once the wizard row is gone", () => {
  let db: Client;
  const runOne = async <T>(text: string, values?: unknown[]) => ((await db.query(text, values)).rows[0] ?? null) as T | null;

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

  /** An organisation the user provisioned (the audit event provisionOrganizationTx writes), completed. */
  const provisioned = async (userId: string, { member = true } = {}) => {
    const org = crypto.randomUUID();
    await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Org', $1, NOW())`, [org]);
    await db.query(
      `INSERT INTO org_profile (organization_id, legal_entity_name, onboarding_completed_at) VALUES ($1, 'Org', NOW())`,
      [org],
    );
    if (member) {
      await db.query(
        `INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt") VALUES (gen_random_uuid()::text, $1, $2, 'owner', NOW())`,
        [org, userId],
      );
    }
    await db.query(
      `INSERT INTO audit_log (action, actor_user_id, organization_id, detail) VALUES ('org.provisioned', $1, $2, '{}')`,
      [userId, org],
    );
    return org;
  };

  test("a host who finished: a completed organisation, no wizard, not a former owner", async () => {
    const user = await seedGuest(db);
    await provisioned(user);
    const facts = await getOnboardingFacts(user, runOne);
    expect(facts.hasCompletedOrg).toBe(true);
    expect(facts.wizard).toBeNull();
    expect(wizardInProgress(facts)).toBe(false);
    expect(await isFormerOwner(user, runOne)).toBe(false);
  });

  test("an owner removed from the organisation they set up is a former owner", async () => {
    const user = await seedGuest(db);
    await provisioned(user, { member: false });
    expect((await getOnboardingFacts(user, runOne)).hasCompletedOrg).toBe(false);
    expect(await isFormerOwner(user, runOne)).toBe(true);
  });

  test("someone who never provisioned anything is not", async () => {
    const user = await seedGuest(db);
    expect(await isFormerOwner(user, runOne)).toBe(false);
  });

  test("a wizard row means a wizard in progress, even for a member of another organisation", async () => {
    const user = await seedGuest(db);
    await provisioned(user);
    await db.query(`INSERT INTO host_onboarding (user_id, completed_steps, step_data) VALUES ($1, '{}', '{}')`, [user]);
    expect(wizardInProgress(await getOnboardingFacts(user, runOne))).toBe(true);
  });
});
