/**
 * The Go live facts over a real database. Rolled back; skipped without
 * DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { RATES_TAX_INCLUSIVE_DOC_ID } from "@openbookings/authz/rates-doc";
import { DEMO_ORG_ID } from "@openbookings/mode";
import { applyPendingMigrations, connectionString, describeWithDb, seedGuest, seedProperty } from "@openbookings/db/testing";
import { ACTIVATE_SQL } from "./go-live";
import { loadCanDecideTeamPasskeys, loadPropertyFacts, loadReadiness } from "./server";

describeWithDb("Go live facts against Postgres", () => {
  let db: Client;
  let propertyId: string;
  let roomId: string;
  let ratePlanId: string;
  let orgId: string;
  let ownerId: string;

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
    ({ propertyId, roomId, ratePlanId } = await seedProperty(db));
    orgId = crypto.randomUUID();
    ownerId = await seedGuest(db);
    await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Org', $1, NOW())`, [orgId]);
    await db.query(
      `INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt") VALUES (gen_random_uuid()::text, $1, $2, 'owner', NOW())`,
      [orgId, ownerId],
    );
    await db.query(
      `INSERT INTO org_profile (organization_id, legal_entity_name, tin) VALUES ($1, 'Org BV', '123456782')`,
      [orgId],
    );
    await db.query(
      `INSERT INTO billing_profiles (organization_id, legal_name, address_line1, postal_code, city, country_code, vat_id, kvk_number, billing_email)
       VALUES ($1, 'Org BV', 'Keizersgracht 1', '1015 AA', 'Amsterdam', 'NL', 'NL123456789B01', '71920384', 'billing@example.test')`,
      [orgId],
    );
    await db.query(
      `UPDATE properties SET organization_id = $2, is_active = false, cancellation_tier_set_at = NULL WHERE id = $1`,
      [propertyId, orgId],
    );
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  test("the seeded hotel: a priced room, nothing confirmed or chosen, company details complete", async () => {
    const facts = await loadPropertyFacts(db, propertyId);
    expect(facts).toMatchObject({
      propertyId,
      organizationId: orgId,
      isActive: false,
      hasActiveRoom: true,
      hasPricedRate: true,
      ratesConfirmed: false,
      touristTaxRules: 0,
      cancellationChosen: false,
      teamStarted: false,
      teamPasskeysDecided: false,
      companyDetailsMissing: false,
      companyDetailsInvalid: false,
      stripeAccountId: null,
    });
  });

  test("an unknown property has no facts", async () => {
    expect(await loadPropertyFacts(db, crypto.randomUUID())).toBeNull();
  });

  test("a rate at €0 or on an archived room is not a priced rate", async () => {
    await db.query(`UPDATE rate_plans SET bar_cents = 0 WHERE id = $1`, [ratePlanId]);
    expect((await loadPropertyFacts(db, propertyId))?.hasPricedRate).toBe(false);
    await db.query(`UPDATE rate_plans SET bar_cents = 9000 WHERE id = $1`, [ratePlanId]);
    await db.query(`UPDATE rooms SET archived_at = now(), is_active = false WHERE id = $1`, [roomId]);
    const facts = await loadPropertyFacts(db, propertyId);
    expect(facts?.hasPricedRate).toBe(false);
    expect(facts?.hasActiveRoom).toBe(false);
  });

  test("the rates confirmation, a \"none here\" rule and the cancellation choice", async () => {
    await db.query(
      `INSERT INTO org_consent (organization_id, doc_id, signed_by_user_id, signer_full_name, signed_at)
       VALUES ($1, $2, $3, 'Owner', now())`,
      [orgId, RATES_TAX_INCLUSIVE_DOC_ID, ownerId],
    );
    await db.query(
      `INSERT INTO tourist_tax_rules (property_id, effective_from, charges, children_exempt, infants_taxed, created_by)
       VALUES ($1, CURRENT_DATE, '[]'::jsonb, false, false, $2)`,
      [propertyId, ownerId],
    );
    await db.query(`UPDATE properties SET cancellation_tier_set_at = now() WHERE id = $1`, [propertyId]);
    const facts = await loadPropertyFacts(db, propertyId);
    expect(facts?.ratesConfirmed).toBe(true);
    expect(facts?.touristTaxRules).toBe(1);
    expect(facts?.cancellationChosen).toBe(true);
  });

  test("the team counts with a second member or a pending invitation, not an expired one", async () => {
    await db.query(
      `INSERT INTO "invitation" (id, "organizationId", email, role, status, "expiresAt", "createdAt", "inviterId")
       VALUES (gen_random_uuid()::text, $1, 'old@example.test', 'manager', 'pending', now() - interval '1 day', now() - interval '8 days', $2)`,
      [orgId, ownerId],
    );
    expect((await loadPropertyFacts(db, propertyId))?.teamStarted).toBe(false);
    await db.query(
      `INSERT INTO "invitation" (id, "organizationId", email, role, status, "expiresAt", "createdAt", "inviterId")
       VALUES (gen_random_uuid()::text, $1, 'new@example.test', 'manager', 'pending', now() + interval '6 days', now(), $2)`,
      [orgId, ownerId],
    );
    expect((await loadPropertyFacts(db, propertyId))?.teamStarted).toBe(true);
  });

  test("only an owner or admin member (also comma-joined) may decide team passkeys", async () => {
    const as = async (role: string) => {
      const u = await seedGuest(db);
      await db.query(
        `INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt") VALUES (gen_random_uuid()::text, $1, $2, $3, NOW())`,
        [orgId, u, role],
      );
      return loadCanDecideTeamPasskeys(db, u, orgId);
    };
    expect(await as("owner")).toBe(true);
    expect(await as("admin")).toBe(true);
    expect(await as("admin,member")).toBe(true);
    expect(await as("manager")).toBe(false);
    expect(await as("frontdesk")).toBe(false);
    expect(await loadCanDecideTeamPasskeys(db, await seedGuest(db), orgId)).toBe(false);
  });

  test("nobody decides team passkeys for the demo organisation, not even its owners", async () => {
    await db.query(
      `INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Demo', $1, NOW()) ON CONFLICT (id) DO NOTHING`,
      [DEMO_ORG_ID],
    );
    const u = await seedGuest(db);
    await db.query(
      `INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt") VALUES (gen_random_uuid()::text, $1, $2, 'owner', NOW())`,
      [DEMO_ORG_ID, u],
    );
    expect(await loadCanDecideTeamPasskeys(db, u, DEMO_ORG_ID)).toBe(false);
  });

  test("team passkeys are decided once auth_policy has requirePasskey, true or false", async () => {
    await db.query(`UPDATE org_profile SET auth_policy = '{}'::jsonb WHERE organization_id = $1`, [orgId]);
    expect((await loadPropertyFacts(db, propertyId))?.teamPasskeysDecided).toBe(false);
    await db.query(`UPDATE org_profile SET auth_policy = '{"requirePasskey": false}'::jsonb WHERE organization_id = $1`, [orgId]);
    expect((await loadPropertyFacts(db, propertyId))?.teamPasskeysDecided).toBe(true);
    await db.query(`UPDATE org_profile SET auth_policy = '{"requirePasskey": true}'::jsonb WHERE organization_id = $1`, [orgId]);
    expect((await loadPropertyFacts(db, propertyId))?.teamPasskeysDecided).toBe(true);
  });

  test("company details are missing without a TIN or with an incomplete registered address (Q5)", async () => {
    await db.query(`UPDATE org_profile SET tin = NULL WHERE organization_id = $1`, [orgId]);
    expect((await loadPropertyFacts(db, propertyId))?.companyDetailsMissing).toBe(true);
    await db.query(`UPDATE org_profile SET tin = '123456782' WHERE organization_id = $1`, [orgId]);
    await db.query(`UPDATE billing_profiles SET city = NULL WHERE organization_id = $1`, [orgId]);
    expect((await loadPropertyFacts(db, propertyId))?.companyDetailsMissing).toBe(true);
    await db.query(`DELETE FROM billing_profiles WHERE organization_id = $1`, [orgId]);
    expect((await loadPropertyFacts(db, propertyId))?.companyDetailsMissing).toBe(true);
  });

  test("a German company without its register court is missing it", async () => {
    await db.query(
      `UPDATE billing_profiles SET country_code = 'DE', vat_id = 'DE123456788', kvk_number = 'HRB 245871' WHERE organization_id = $1`,
      [orgId],
    );
    await db.query(`UPDATE org_profile SET tin = 'DE123456788-00001' WHERE organization_id = $1`, [orgId]);
    expect(await loadPropertyFacts(db, propertyId)).toMatchObject({ companyDetailsMissing: true });
    await db.query(`UPDATE org_profile SET registration_court = 'Amtsgericht München' WHERE organization_id = $1`, [orgId]);
    expect(await loadPropertyFacts(db, propertyId)).toMatchObject({ companyDetailsMissing: false, companyDetailsInvalid: false });
  });

  test("a missing registration number is missing; one that fails the country's rule is invalid", async () => {
    await db.query(`UPDATE billing_profiles SET kvk_number = ' ' WHERE organization_id = $1`, [orgId]);
    expect(await loadPropertyFacts(db, propertyId)).toMatchObject({ companyDetailsMissing: true });
    await db.query(`UPDATE billing_profiles SET kvk_number = '1234' WHERE organization_id = $1`, [orgId]);
    expect(await loadPropertyFacts(db, propertyId)).toMatchObject({ companyDetailsMissing: false, companyDetailsInvalid: true });
  });

  test("company details that are there but fail the current rules for the country", async () => {
    // A Dutch RSIN that fails the elfproef.
    await db.query(`UPDATE org_profile SET tin = '123456789' WHERE organization_id = $1`, [orgId]);
    expect((await loadPropertyFacts(db, propertyId))?.companyDetailsInvalid).toBe(true);
    // A Belgian company's TIN is its enterprise number, the VAT number's digits.
    await db.query(
      `UPDATE billing_profiles SET country_code = 'BE', vat_id = 'BE0123456749', kvk_number = '0123456749' WHERE organization_id = $1`,
      [orgId],
    );
    await db.query(`UPDATE org_profile SET tin = 'BE-1234' WHERE organization_id = $1`, [orgId]);
    expect((await loadPropertyFacts(db, propertyId))?.companyDetailsInvalid).toBe(true);
    await db.query(`UPDATE org_profile SET tin = '0123.456.749' WHERE organization_id = $1`, [orgId]);
    expect((await loadPropertyFacts(db, propertyId))?.companyDetailsInvalid).toBe(false);
    // Issued by another country: taken as given.
    await db.query(`UPDATE org_profile SET tin = 'DE123', tin_country = 'DE' WHERE organization_id = $1`, [orgId]);
    expect((await loadPropertyFacts(db, propertyId))?.companyDetailsInvalid).toBe(false);
  });

  test("readiness leaves Stripe to the Stripe block and is empty with the gate off", async () => {
    await db.query(`UPDATE properties SET stripe_account_id = NULL WHERE id = $1`, [propertyId]);
    const missing = await loadReadiness(db, propertyId, {});
    expect(missing).not.toContain("stripe_account");
    expect(missing).toContain("rates_confirmed");
    expect(await loadReadiness(db, propertyId, { PROPERTY_READINESS_ENFORCE: "off" })).toEqual([]);
  });

  test("going live flips is_active once and records who did it", async () => {
    const first = await db.query(ACTIVATE_SQL, [propertyId, ownerId]);
    expect(first.rows).toEqual([{ ok: true }]);
    expect((await loadPropertyFacts(db, propertyId))?.isActive).toBe(true);
    // A second click finds it live: no second audit row.
    expect((await db.query(ACTIVATE_SQL, [propertyId, ownerId])).rows).toEqual([]);
    const audit = await db.query(
      `SELECT actor_user_id, organization_id, detail FROM audit_log WHERE action = 'property.went-live' AND detail->>'propertyId' = $1`,
      [propertyId],
    );
    expect(audit.rows).toEqual([{ actor_user_id: ownerId, organization_id: orgId, detail: { propertyId } }]);
  });
});
