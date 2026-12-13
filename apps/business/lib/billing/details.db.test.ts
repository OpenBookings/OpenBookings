import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrations, connectionString, describeWithDb } from "@openbookings/db/testing";
import { billingDetailsSchema, storeBillingDetails } from "./details";

const german = {
  legalName: "Isar Hotels GmbH",
  addressLine1: "Leopoldstraße 1",
  addressLine2: "",
  postalCode: "80802",
  city: "München",
  countryCode: "DE",
  vatId: "DE123456788",
  kvkNumber: "HRB 245871",
  registrationCourt: "Amtsgericht München",
  tin: "DE123456788-00001",
  billingEmail: "billing@isar.test",
};

describeWithDb("storing the billing details", () => {
  let db: Client;
  let orgId: string;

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
    orgId = `org-${crypto.randomUUID()}`;
    await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Org', $1, NOW())`, [orgId]);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const store = (input: object) => storeBillingDetails(db, orgId, billingDetailsSchema.parse(input), { requester: null });
  const saved = async () =>
    (
      await db.query(
        `SELECT bp.kvk_number, op.registration_court FROM billing_profiles bp JOIN org_profile op USING (organization_id) WHERE organization_id = $1`,
        [orgId],
      )
    ).rows[0];

  test("a German company's register court goes to org_profile, the number to the billing profile", async () => {
    await store(german);
    expect(await saved()).toEqual({ kvk_number: "HRB 245871", registration_court: "Amtsgericht München" });
  });

  test("moving the company out of Germany clears the court", async () => {
    await store(german);
    await store({ ...german, countryCode: "NL", vatId: "NL859371246B01", kvkNumber: "71920384", tin: "123456782" });
    expect(await saved()).toEqual({ kvk_number: "71920384", registration_court: null });
  });
});
