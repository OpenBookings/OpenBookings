import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Client, type PoolClient } from "pg";
import { AGREEMENT } from "@/lib/onboarding/example-agreement";
import { applyPendingMigrations } from "@openbookings/db/testing";
import { CONNECT_OWNER_METADATA_KEY } from "@openbookings/stripe";
import { completeOnboardingFor, type CompleteOnboardingDeps } from "./complete";

const connectionString = process.env.DATABASE_URL;
const describeWithDb = connectionString ? describe : describe.skip;

const agreement = {
  signedAt: "2026-12-11T10:00:00.000Z",
  signerIp: "198.51.100.9",
  docId: AGREEMENT.docId,
  version: AGREEMENT.version,
  documentUrl: "/legal/host-agreement/v/x",
  signerName: "Dirk Director",
  signerRole: "Director",
  signerEmail: "dirk@example.test",
  signedVia: "link",
  legalCompanyName: "x",
};

describeWithDb("completeOnboardingFor against Postgres", () => {
  let db: Client;
  let account: Record<string, unknown>;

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

  const deps = (): CompleteOnboardingDeps => ({
    db,
    transaction: async (fn) => {
      await db.query("SAVEPOINT complete");
      try {
        const result = await fn(db as unknown as PoolClient);
        await db.query("RELEASE SAVEPOINT complete");
        return result;
      } catch (error) {
        await db.query("ROLLBACK TO SAVEPOINT complete");
        throw error;
      }
    },
    agreement: AGREEMENT,
    retrieveAccount: async (id: string) => ({ id, ...account }) as never,
  });

  /** A host who finished all four steps; Stripe has their details and is still reviewing. */
  const host = async (overrides: Record<string, unknown> = {}) => {
    const id = `complete-${crypto.randomUUID()}`;
    const email = `${id}@example.test`;
    const stripeAccountId = `acct_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'Gina', $2, true, 'business')`,
      [id, email],
    );
    const stepData = {
      company: {
        legalName: `Complete Test ${id}`,
        vatNumber: "NL859371246B01",
        registrationNumber: "71920384",
        tin: "123456782",
        registeredAddress: { line1: "Herengracht 214", postalCode: "1016 BS", city: "Amsterdam", countryCode: "NL" },
        fullName: "Gina Manager",
        roleTitle: "General manager",
      },
      hotel: {
        name: `Hotel ${id}`,
        rooms: 42,
        phone: "+31 20 123 4567",
        address: { streetAddress: "Herengracht 214", city: "Amsterdam", postalCode: "1016 BS", country: "NL" },
        coordinates: [4.89, 52.37],
      },
      "legal-n-boring": { hostAgreement: agreement },
      stripe_account_id: stripeAccountId,
      ...overrides,
    };
    await db.query(`INSERT INTO host_onboarding (user_id, completed_steps, step_data) VALUES ($1, $2, $3)`, [
      id,
      ["company", "hotel", "agreement"],
      JSON.stringify(stepData),
    ]);
    account = {
      details_submitted: true,
      charges_enabled: false,
      payouts_enabled: false,
      requirements: { currently_due: [], eventually_due: [] },
      metadata: { [CONNECT_OWNER_METADATA_KEY]: id },
    };
    return { id, email, stripeAccountId };
  };

  const wizardRow = async (userId: string) =>
    (await db.query(`SELECT 1 FROM host_onboarding WHERE user_id = $1`, [userId])).rowCount;

  test("completes while Stripe is still reviewing, keeps the evidence and deletes the wizard row", async () => {
    const h = await host();
    await db.query(
      `INSERT INTO host_agreement_sign_requests
         (requested_by_user_id, signer_name, signer_role, signer_email, legal_company_name, doc_id, token_hash, expires_at)
       VALUES ($1, 'x', 'x', 'x@example.test', 'x', 'x', repeat('a', 64), now() + interval '1 day')`,
      [h.id],
    );
    const result = await completeOnboardingFor(deps(), h);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const orgId = result.organizationId!;

    const profile = await db.query(
      `SELECT onboarding_completed_at IS NOT NULL AS done, tin, stripe_account_id FROM org_profile WHERE organization_id = $1`,
      [orgId],
    );
    expect(profile.rows[0]).toEqual({ done: true, tin: "123456782", stripe_account_id: h.stripeAccountId });

    const consent = await db.query(
      `SELECT signer_full_name, signer_email, signed_via, signer_ip, document_url, signed_by_user_id
         FROM org_consent WHERE organization_id = $1 AND doc_id = $2`,
      [orgId, AGREEMENT.docId],
    );
    expect(consent.rows).toEqual([
      {
        signer_full_name: "Dirk Director",
        signer_email: "dirk@example.test",
        signed_via: "link",
        signer_ip: "198.51.100.9",
        document_url: "/legal/host-agreement/v/x",
        signed_by_user_id: h.id,
      },
    ]);

    const property = await db.query(
      `SELECT p.organization_id, p.declared_room_count, p.is_active, p.cancellation_tier_set_at, c.contact_phone
         FROM properties p JOIN property_content c ON c.property_id = p.id WHERE p.owner_user_id = $1`,
      [h.id],
    );
    expect(property.rows).toEqual([
      { organization_id: orgId, declared_room_count: 42, is_active: false, cancellation_tier_set_at: null, contact_phone: "+31 20 123 4567" },
    ]);

    const billing = await db.query(`SELECT billing_email FROM billing_profiles WHERE organization_id = $1`, [orgId]);
    expect(billing.rows[0].billing_email).toBe(h.email);

    expect(await wizardRow(h.id)).toBe(0);
    expect(
      (await db.query(`SELECT 1 FROM host_agreement_sign_requests WHERE requested_by_user_id = $1`, [h.id])).rowCount,
    ).toBe(0);
  });

  test("answers saved in another tab while Stripe answers are the ones provisioned", async () => {
    const h = await host();
    const d = deps();
    const retrieve = d.retrieveAccount;
    d.retrieveAccount = (async (id: string) => {
      await db.query(
        `UPDATE host_onboarding SET step_data = jsonb_set(step_data, '{hotel,phone}', '"+31 20 765 4321"') WHERE user_id = $1`,
        [h.id],
      );
      return retrieve(id);
    }) as typeof retrieve;
    const result = await completeOnboardingFor(d, h);
    expect(result.ok).toBe(true);
    const phone = await db.query(
      `SELECT c.contact_phone FROM properties p JOIN property_content c ON c.property_id = p.id WHERE p.owner_user_id = $1`,
      [h.id],
    );
    expect(phone.rows).toEqual([{ contact_phone: "+31 20 765 4321" }]);
  });

  test("answers made invalid in another tab meanwhile refuse completion, and nothing is written", async () => {
    const h = await host();
    const d = deps();
    const retrieve = d.retrieveAccount;
    d.retrieveAccount = (async (id: string) => {
      await db.query(
        `UPDATE host_onboarding SET step_data = jsonb_set(step_data, '{hotel,rooms}', '5') WHERE user_id = $1`,
        [h.id],
      );
      return retrieve(id);
    }) as typeof retrieve;
    expect(await completeOnboardingFor(d, h)).toEqual({ ok: false, reason: "hotel" });
    expect(await wizardRow(h.id)).toBe(1);
    expect((await db.query(`SELECT 1 FROM properties WHERE owner_user_id = $1`, [h.id])).rowCount).toBe(0);
  });

  test("a second call finds the organisation and changes nothing", async () => {
    const h = await host();
    const first = await completeOnboardingFor(deps(), h);
    const again = await completeOnboardingFor(deps(), h);
    expect(again).toEqual({ ok: true, organizationId: first.ok ? first.organizationId : null, alreadyComplete: true });
  });

  test("refused without the current agreement, and nothing is written", async () => {
    const h = await host({ "legal-n-boring": {} });
    expect(await completeOnboardingFor(deps(), h)).toEqual({ ok: false, reason: "agreement" });
    expect(await wizardRow(h.id)).toBe(1);
  });

  test("a host who accepted can finish while the legal site can't be reached", async () => {
    const h = await host();
    expect((await completeOnboardingFor({ ...deps(), agreement: null }, h)).ok).toBe(true);
  });

  test("refused while the agreement waits for someone else", async () => {
    const h = await host({ "legal-n-boring": { hostAgreement: { ...agreement, docId: "host-agreement@0.1" } } });
    expect(await completeOnboardingFor(deps(), h)).toEqual({ ok: false, reason: "agreement" });
  });

  test("refused until Stripe has the host's details", async () => {
    const h = await host();
    account.details_submitted = false;
    expect(await completeOnboardingFor(deps(), h)).toEqual({ ok: false, reason: "payments" });
    expect(await wizardRow(h.id)).toBe(1);
  });

  test("refused without a Stripe account", async () => {
    const h = await host({ stripe_account_id: undefined });
    expect(await completeOnboardingFor(deps(), h)).toEqual({ ok: false, reason: "payments" });
  });

  test("refused for a hotel below the room minimum", async () => {
    const h = await host();
    await db.query(
      `UPDATE host_onboarding SET step_data = jsonb_set(step_data, '{hotel,rooms}', '5') WHERE user_id = $1`,
      [h.id],
    );
    expect(await completeOnboardingFor(deps(), h)).toEqual({ ok: false, reason: "hotel" });
  });

  test("a Stripe account stamped for someone else is refused", async () => {
    const h = await host();
    account.metadata = { [CONNECT_OWNER_METADATA_KEY]: "someone-else" };
    expect(await completeOnboardingFor(deps(), h)).toEqual({ ok: false, reason: "wrong-owner" });
  });

  test("a removed owner can't provision a second organisation on the same account", async () => {
    const h = await host();
    const org = crypto.randomUUID();
    await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Taken', $1, NOW())`, [org]);
    await db.query(
      `INSERT INTO org_profile (organization_id, legal_entity_name, stripe_account_id, onboarding_completed_at)
       VALUES ($1, 'Taken', $2, NOW())`,
      [org, h.stripeAccountId],
    );
    expect(await completeOnboardingFor(deps(), h)).toEqual({ ok: false, reason: "account-taken" });
    expect(await wizardRow(h.id)).toBe(1);
  });

  test("old-wizard records org_consent never kept are archived before the row goes", async () => {
    const legacyClick = { signedAt: "2026-10-01T00:00:00.000Z", signerIp: "203.0.113.5" };
    const h = await host({ "legal-n-boring": { hostAgreement: agreement, partnerAgreement: legacyClick } });
    const result = await completeOnboardingFor(deps(), h);
    expect(result.ok).toBe(true);
    const archived = await db.query(
      `SELECT detail FROM audit_log WHERE action = 'onboarding.scratchpad-archived' AND actor_user_id = $1`,
      [h.id],
    );
    expect(archived.rows[0].detail).toEqual({ "legal-n-boring": { partnerAgreement: legacyClick } });
  });
});
