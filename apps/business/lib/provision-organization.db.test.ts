import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Client, type PoolClient } from "pg";
import { DEMO_ORG_ID } from "@openbookings/mode";
import { HOST_AGREEMENT_DOC_ID } from "@openbookings/authz/host-agreement";
import { applyPendingMigrations } from "@openbookings/db/testing";
import { RATES_TAX_INCLUSIVE_DOC_ID } from "@openbookings/authz/rates-doc";
import { missingAgreementEvidenceTx, provisionOrganizationTx } from "./provision-organization";

const connectionString = process.env.DATABASE_URL;
const describeWithDb = connectionString ? describe : describe.skip;

describeWithDb("provisionOrganizationTx", () => {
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
  afterEach(() => db.query("ROLLBACK"));

  const user = async () => {
    const id = `prov-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'U', $2, true, 'business')`,
      [id, `${id}@example.test`],
    );
    return id;
  };
  const join = (orgId: string, userId: string) =>
    db.query(
      `INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt") VALUES (gen_random_uuid()::text, $1, $2, 'owner', NOW())`,
      [orgId, userId],
    );
  const ensureDemoOrg = () =>
    db.query(
      `INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Demo', 'demo-provision-test', NOW()) ON CONFLICT (id) DO NOTHING`,
      [DEMO_ORG_ID],
    );
  const company = () => ({
    legalName: `Provision Test ${crypto.randomUUID()}`,
    vatNumber: "NL859371246B01",
    registrationNumber: "71920384",
    tin: "123456782",
    registeredAddress: { line1: "Herengracht 214", postalCode: "1016 BS", city: "Amsterdam", countryCode: "NL" },
    fullName: "Test Owner",
    roleTitle: "Owner",
  });
  const legal = () => ({ company: company(), legal: {}, billingEmail: "owner@example.test" });

  test("a host who only owns the demo org gets their own organisation", async () => {
    const userId = await user();
    await ensureDemoOrg();
    await join(DEMO_ORG_ID, userId);

    const result = await provisionOrganizationTx(db as unknown as PoolClient, {
      userId,
      ...legal(),
      stripeAccountId: "acct_test_provision",
    });

    expect(result.organizationId).not.toBe(DEMO_ORG_ID);
    expect(result.alreadyProvisioned).toBe(false);
    const profile = await db.query(
      `SELECT 1 FROM org_profile WHERE organization_id = $1 AND stripe_account_id = 'acct_test_provision'`,
      [result.organizationId],
    );
    expect(profile.rowCount).toBe(1);
  });

  test("an existing real org is still returned", async () => {
    const userId = await user();
    await ensureDemoOrg();
    const realOrg = crypto.randomUUID();
    await db.query(
      `INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Real', $1, NOW())`,
      [realOrg],
    );
    await join(DEMO_ORG_ID, userId);
    await join(realOrg, userId);

    const result = await provisionOrganizationTx(db as unknown as PoolClient, {
      userId,
      ...legal(),
      stripeAccountId: null,
    });

    expect(result.organizationId).toBe(realOrg);
    expect(result.alreadyProvisioned).toBe(true);
  });

  test("records the Host Agreement under its version, and drops unversioned legacy clicks", async () => {
    const userId = await user();
    const signedAt = "2026-11-16T10:00:00.000Z";
    const result = await provisionOrganizationTx(db as unknown as PoolClient, {
      userId,
      ...legal(),
      legal: {
        hostAgreement: {
          signedAt,
          signerIp: "203.0.113.7",
          docId: HOST_AGREEMENT_DOC_ID,
          version: "1.2",
          documentUrl: "https://example.test/host-agreement",
        },
        partnerAgreement: { signedAt, signerIp: "203.0.113.7" },
        dpa: { signedAt, signerIp: "203.0.113.7" },
      },
      stripeAccountId: null,
    });

    const consents = await db.query<{ doc_id: string; signer_ip: string; document_url: string | null }>(
      `SELECT doc_id, signer_ip, document_url FROM org_consent WHERE organization_id = $1 ORDER BY doc_id`,
      [result.organizationId],
    );
    // Where the accepted text was published is part of the acceptance, which
    // outlives the 2-year security log.
    expect(consents.rows).toEqual([
      { doc_id: HOST_AGREEMENT_DOC_ID, signer_ip: "203.0.113.7", document_url: "https://example.test/host-agreement" },
    ]);

    const audit = await db.query<{ detail: { hostAgreement?: { docId: string; documentUrl?: string } } }>(
      `SELECT detail FROM audit_log WHERE organization_id = $1 AND action = 'org.provisioned'`,
      [result.organizationId],
    );
    expect(audit.rows[0]?.detail.hostAgreement).toEqual({ docId: HOST_AGREEMENT_DOC_ID });
  });

  test("writes the company's TIN and numbers, and its billing profile with the VIES answer", async () => {
    const userId = await user();
    const c = company();
    const result = await provisionOrganizationTx(db as unknown as PoolClient, {
      userId,
      company: {
        ...c,
        vies: { vatNumber: c.vatNumber, valid: true, requestId: "WAPI1", checkedAt: "2026-12-11T10:00:00.000Z" },
      },
      legal: {},
      stripeAccountId: null,
      billingEmail: "owner@example.test",
    });

    const profile = await db.query(
      `SELECT legal_entity_name, kvk_number, vat_number, tin, tin_country, registration_court
         FROM org_profile WHERE organization_id = $1`,
      [result.organizationId],
    );
    expect(profile.rows[0]).toEqual({
      legal_entity_name: c.legalName,
      kvk_number: "71920384",
      vat_number: "NL859371246B01",
      tin: "123456782",
      // The TIN's country defaults to the registered address's.
      tin_country: "NL",
      registration_court: null,
    });

    const billing = await db.query(
      `SELECT legal_name, address_line1, postal_code, city, country_code, vat_id, kvk_number, billing_email,
              vat_id_valid, vies_request_id
         FROM billing_profiles WHERE organization_id = $1`,
      [result.organizationId],
    );
    expect(billing.rows[0]).toEqual({
      legal_name: c.legalName,
      address_line1: "Herengracht 214",
      postal_code: "1016 BS",
      city: "Amsterdam",
      country_code: "NL",
      vat_id: "NL859371246B01",
      kvk_number: "71920384",
      billing_email: "owner@example.test",
      vat_id_valid: true,
      vies_request_id: "WAPI1",
    });
  });

  test("a German company keeps its register court, and a TIN from another country says which", async () => {
    const userId = await user();
    const c = company();
    const result = await provisionOrganizationTx(db as unknown as PoolClient, {
      userId,
      company: {
        ...c,
        vatNumber: "DE123456788",
        registrationNumber: "HRB 245871",
        registrationCourt: "Amtsgericht München",
        tin: "ATU12345678",
        tinCountry: "AT",
        registeredAddress: { line1: "Maximilianstraße 17", postalCode: "80539", city: "München", countryCode: "DE" },
      },
      legal: {},
      stripeAccountId: null,
      billingEmail: "owner@example.test",
    });
    const profile = await db.query(
      `SELECT kvk_number, tin, tin_country, registration_court FROM org_profile WHERE organization_id = $1`,
      [result.organizationId],
    );
    expect(profile.rows[0]).toEqual({
      kvk_number: "HRB 245871",
      tin: "ATU12345678",
      tin_country: "AT",
      registration_court: "Amtsgericht München",
    });
  });

  test("a VIES answer about another number is not recorded", async () => {
    const userId = await user();
    const c = company();
    const result = await provisionOrganizationTx(db as unknown as PoolClient, {
      userId,
      company: { ...c, vies: { vatNumber: "NL000000000B01", valid: false, requestId: null, checkedAt: "2026-12-11T10:00:00.000Z" } },
      legal: {},
      stripeAccountId: null,
      billingEmail: "owner@example.test",
    });
    const billing = await db.query(`SELECT vat_id_valid FROM billing_profiles WHERE organization_id = $1`, [
      result.organizationId,
    ]);
    expect(billing.rows[0].vat_id_valid).toBeNull();
  });

  test("an acceptance through a link names the signer, with the asking host as the account", async () => {
    const userId = await user();
    const record = {
      signedAt: "2026-12-11T10:00:00.000Z",
      signerIp: "198.51.100.9",
      docId: HOST_AGREEMENT_DOC_ID,
      version: "x",
      documentUrl: "https://example.test/host-agreement",
      signerName: "Dirk Director",
      signerRole: "Director",
      signerEmail: "dirk@example.test",
      signedVia: "link" as const,
      legalCompanyName: "x",
    };
    const result = await provisionOrganizationTx(db as unknown as PoolClient, {
      ...legal(),
      userId,
      legal: { hostAgreement: record },
      stripeAccountId: null,
    });

    const consent = await db.query(
      `SELECT signed_by_user_id, signer_full_name, signer_role_title, signer_email, signed_via, signer_ip
         FROM org_consent WHERE organization_id = $1 AND doc_id = $2`,
      [result.organizationId, HOST_AGREEMENT_DOC_ID],
    );
    expect(consent.rows).toEqual([
      {
        signed_by_user_id: userId,
        signer_full_name: "Dirk Director",
        signer_role_title: "Director",
        signer_email: "dirk@example.test",
        signed_via: "link",
        signer_ip: "198.51.100.9",
      },
    ]);
    expect(await missingAgreementEvidenceTx(db as unknown as PoolClient, result.organizationId, record)).toEqual([]);
    expect(
      await missingAgreementEvidenceTx(db as unknown as PoolClient, result.organizationId, { ...record, signerIp: "1.1.1.1" }),
    ).toEqual(["signer_ip"]);

    const audit = await db.query(
      `SELECT detail FROM audit_log WHERE organization_id = $1 AND action = 'org.provisioned'`,
      [result.organizationId],
    );
    expect(audit.rows[0].detail.hostAgreement).toEqual({
      docId: HOST_AGREEMENT_DOC_ID,
      signerEmail: "dirk@example.test",
      signedVia: "link",
    });
  });

  test("the old wizard's rates statement is still carried over", async () => {
    const userId = await user();
    const result = await provisionOrganizationTx(db as unknown as PoolClient, {
      ...legal(),
      userId,
      legal: { fullName: "Old Owner", ratesInclusive: { signedAt: "2026-11-01T00:00:00.000Z", signerIp: "203.0.113.2" } },
      stripeAccountId: null,
    });
    const consent = await db.query(
      `SELECT doc_id, signer_full_name, signed_via FROM org_consent WHERE organization_id = $1`,
      [result.organizationId],
    );
    expect(consent.rows).toEqual([{ doc_id: RATES_TAX_INCLUSIVE_DOC_ID, signer_full_name: "Old Owner", signed_via: "self" }]);
  });
});
