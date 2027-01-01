import { RATES_TAX_INCLUSIVE_DOC_ID } from "@openbookings/authz/rates-doc";
import { recordViesResult, upsertBillingProfile } from "@openbookings/billing/profiles";
import { acceptances, type LegalSignatureRecord } from "@/app/(onboarding)/onboarding/_lib/host-agreement";
import { DEMO_ORG_ID } from "@openbookings/mode";
import type { PoolClient } from "pg";
import {
  compactVat,
  type CompanyData,
  type CompanyVies,
  type LegalNBoringData,
} from "@/app/(onboarding)/onboarding/_lib/step-data";

/**
 * Org provisioning (handoff task 9). One transactional function, called on
 * host signup completion — not spread across the 4-step onboarding — so an
 * abandoned onboarding leaves zero org rows and a failed one rolls back
 * completely.
 *
 * Rate-plan scaffolding is deliberately absent: rate_plans are room-scoped
 * (schema), and a draft property has no rooms yet. The default rate plan is
 * created with the first room instead.
 *
 * The host's property row is NOT created here. promoteOnboardingToProperty
 * (app/(onboarding)/onboarding/promotion.ts) owns that — it handles slug
 * collisions, country->timezone mapping, and seeds property_content, and is
 * shared with the backfill script. completeOnboarding calls both inside one
 * transaction and links the property to the org afterwards.
 */

/** Slugs that can never become org slugs (route/subdomain collisions). */
export const RESERVED_ORG_SLUGS = new Set([
  "admin",
  "api",
  "support",
  "www",
  "business",
  "app",
]);

export function slugifyOrgName(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  if (!slug || RESERVED_ORG_SLUGS.has(slug)) return slug ? `${slug}-org` : "org";
  return slug;
}

export type ProvisionInput = {
  userId: string;
  /**
   * The finished company step: legal name, VAT, registration number (and
   * court, in Germany), TIN and the country that issued it, registered
   * address, signer. The TIN's country defaults to the registered address's.
   */
  company: Omit<CompanyData, "tinCountry" | "registrationCourt"> &
    Partial<Pick<CompanyData, "tinCountry" | "registrationCourt">> & { vies?: CompanyVies };
  /** The legal step: the Host Agreement acceptance, and the old wizard's rates statement if given there. */
  legal: LegalNBoringData;
  stripeAccountId: string | null;
  /** Where commission invoices go: the host's own address. */
  billingEmail: string;
};

export type ProvisionResult = {
  organizationId: string;
  slug: string;
  alreadyProvisioned: boolean;
};

/**
 * Runs inside the caller's transaction (`withTransaction` from
 * @openbookings/db). Idempotent per user: if the user already owns a real org (the shared demo
 * organisation never counts),
 * returns it untouched, so a retried completeOnboarding never creates a
 * second org.
 */
export async function provisionOrganizationTx(
  client: PoolClient,
  input: ProvisionInput,
): Promise<ProvisionResult> {
  // Serialize concurrent completions for the same user (double-submit).
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
    `provision-org:${input.userId}`,
  ]);

  const existing = await client.query<{ organizationId: string; slug: string }>(
    `SELECT m."organizationId", o.slug
     FROM "member" m JOIN "organization" o ON o.id = m."organizationId"
     WHERE m."userId" = $1 AND m.role = 'owner' AND m."organizationId" <> $2
     ORDER BY m."createdAt", m."organizationId"
     LIMIT 1`,
    [input.userId, DEMO_ORG_ID],
  );
  if (existing.rows[0]) {
    return {
      organizationId: existing.rows[0].organizationId,
      slug: existing.rows[0].slug,
      alreadyProvisioned: true,
    };
  }

  const orgName = input.company.legalName.trim();
  if (!orgName) throw new Error("Legal company name is required to provision an organization");

  // 1. Organization + unique slug.
  const base = slugifyOrgName(orgName);
  let slug = base;
  for (let attempt = 2; ; attempt++) {
    const taken = await client.query(
      `SELECT 1 FROM "organization" WHERE slug = $1`,
      [slug],
    );
    if (taken.rowCount === 0) break;
    slug = `${base}-${attempt}`;
  }
  const org = await client.query<{ id: string }>(
    `INSERT INTO "organization" (id, name, slug, "createdAt")
     VALUES (gen_random_uuid()::text, $1, $2, NOW())
     RETURNING id`,
    [orgName, slug],
  );
  const organizationId = org.rows[0]!.id;

  // 2. Legal/financial profile — typed columns, not plugin metadata JSON. The
  // TIN and its country are what DAC7 reporting needs; kvk_number holds the
  // registration number of any country.
  await client.query(
    `INSERT INTO org_profile
       (organization_id, legal_entity_name, kvk_number, vat_number, tin, tin_country, registration_court, stripe_account_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      organizationId,
      orgName,
      input.company.registrationNumber || null,
      input.company.vatNumber || null,
      input.company.tin || null,
      input.company.tinCountry || input.company.registeredAddress.countryCode || null,
      input.company.registrationCourt?.trim() || null,
      input.stripeAccountId,
    ],
  );

  // The buyer on commission invoices, from the same step, with the VIES
  // answer the step got for this VAT number.
  const vatId = compactVat(input.company.vatNumber);
  await upsertBillingProfile(client, organizationId, {
    legalName: orgName,
    addressLine1: input.company.registeredAddress.line1,
    postalCode: input.company.registeredAddress.postalCode,
    city: input.company.registeredAddress.city,
    countryCode: input.company.registeredAddress.countryCode,
    vatId,
    kvkNumber: input.company.registrationNumber || null,
    billingEmail: input.billingEmail,
  });
  const vies = input.company.vies;
  if (vies && vies.vatNumber === vatId) {
    await recordViesResult(client, organizationId, {
      valid: vies.valid,
      requestId: vies.requestId,
      checkedAt: new Date(vies.checkedAt),
    });
  }

  // 3. Owner membership.
  await client.query(
    `INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt")
     VALUES (gen_random_uuid()::text, $1, $2, 'owner', NOW())`,
    [organizationId, input.userId],
  );

  // 4. Consent rows, one per accepted version of the Host Agreement. Its
  // doc_id carries the version (`host-agreement@1.2`); the DPA is part of it. Legacy
  // `partnerAgreement` / `dpa` clicks showed no text and are not carried over.
  const [hostAgreement, ...upcoming] = acceptances(input.legal);
  for (const record of acceptances(input.legal)) await insertAgreementConsentTx(client, organizationId, input, record);
  // The old wizard asked for the rates statement too; new hosts give it on
  // the rates page. Without it the organisation cannot set prices.
  const rates = input.legal.ratesInclusive;
  if (rates) {
    await client.query(
      `INSERT INTO org_consent
         (organization_id, doc_id, signed_by_user_id, signer_full_name,
          signer_role_title, signer_ip, signed_at, signer_email, signed_via)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'self')`,
      [
        organizationId,
        RATES_TAX_INCLUSIVE_DOC_ID,
        input.userId,
        input.legal.fullName || input.company.fullName,
        input.legal.roleTitle || input.company.roleTitle || null,
        rates.signerIp,
        rates.signedAt,
        input.billingEmail,
      ],
    );
  }

  // 5. Audit event.
  await client.query(
    `INSERT INTO audit_log (action, actor_user_id, organization_id, detail)
     VALUES ('org.provisioned', $1, $2, $3)`,
    [
      input.userId,
      organizationId,
      JSON.stringify({
        slug,
        stripeAccountId: input.stripeAccountId,
        // Which version was accepted, by whom and how. Where its text was
        // published is kept in org_consent.document_url: this row goes after
        // 2 years.
        ...(hostAgreement && {
          hostAgreement: {
            docId: hostAgreement.docId,
            ...(hostAgreement.signerEmail && { signerEmail: hostAgreement.signerEmail }),
            ...(hostAgreement.signedVia && { signedVia: hostAgreement.signedVia }),
            ...(upcoming.length > 0 && { upcoming: upcoming.map((r) => r.docId) }),
          },
        }),
      }),
    ],
  );

  // 6. Point the user's live sessions at the new org so activeOrganizationId
  // resolves immediately (task 11: org id comes from the session, never from
  // client input).
  await client.query(
    `UPDATE "session" SET "activeOrganizationId" = $1 WHERE "userId" = $2`,
    [organizationId, input.userId],
  );

  return { organizationId, slug, alreadyProvisioned: false };
}

/**
 * The org_consent row for a Host Agreement acceptance. For an acceptance
 * through a link, `signed_by_user_id` is the host who asked (the "Host
 * account" of 11.6) and the signer is named by `signer_full_name`,
 * `signer_role_title` and `signer_email`. Acceptances from before 2026-12
 * carry no signer in the record; the old legal step's names stand in.
 */
export async function insertAgreementConsentTx(
  client: PoolClient,
  organizationId: string,
  input: Pick<ProvisionInput, "userId" | "company" | "legal">,
  record: LegalSignatureRecord,
): Promise<void> {
  await client.query(
    `INSERT INTO org_consent
       (organization_id, doc_id, signed_by_user_id, signer_full_name,
        signer_role_title, signer_ip, signed_at, document_url, signer_email, signed_via,
        content_hash, acceptance_kind)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      organizationId,
      record.docId,
      input.userId,
      record.signerName || input.legal.fullName || input.company.fullName,
      record.signerRole || input.legal.roleTitle || input.company.roleTitle || null,
      record.signerIp,
      record.signedAt,
      record.documentUrl ?? null,
      record.signerEmail ?? null,
      record.signedVia ?? null,
      record.contentHash ?? null,
      record.kind ?? null,
    ],
  );
}

/**
 * What of an acceptance record org_consent does not hold for `organizationId`
 * (empty when everything is there). completeOnboarding checks this before it
 * deletes the wizard row, the record's only other copy.
 */
export async function missingAgreementEvidenceTx(
  client: PoolClient,
  organizationId: string,
  record: LegalSignatureRecord,
): Promise<string[]> {
  const { rows } = await client.query<{
    signer_full_name: string | null;
    signer_role_title: string | null;
    signer_ip: string | null;
    signed_at: Date;
    document_url: string | null;
    signer_email: string | null;
    signed_via: string | null;
    content_hash: string | null;
    acceptance_kind: string | null;
  }>(
    `SELECT signer_full_name, signer_role_title, signer_ip, signed_at, document_url, signer_email, signed_via, content_hash, acceptance_kind
       FROM org_consent WHERE organization_id = $1 AND doc_id = $2
      ORDER BY signed_at DESC`,
    [organizationId, record.docId],
  );
  const row = rows.find((r) => new Date(r.signed_at).getTime() === new Date(record.signedAt).getTime());
  if (!row) return ["row"];
  const missing: string[] = [];
  if (!row.signer_full_name) missing.push("signer_full_name");
  if (row.signer_ip !== record.signerIp) missing.push("signer_ip");
  if ((row.document_url ?? undefined) !== record.documentUrl) missing.push("document_url");
  if (record.signerRole && row.signer_role_title !== record.signerRole) missing.push("signer_role_title");
  if (record.signerName && row.signer_full_name !== record.signerName) missing.push("signer_full_name");
  if ((row.signer_email ?? undefined) !== record.signerEmail) missing.push("signer_email");
  if ((row.signed_via ?? undefined) !== record.signedVia) missing.push("signed_via");
  if ((row.content_hash ?? undefined) !== record.contentHash) missing.push("content_hash");
  if ((row.acceptance_kind ?? undefined) !== record.kind) missing.push("acceptance_kind");
  return missing;
}
