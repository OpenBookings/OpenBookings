import { RATES_TAX_INCLUSIVE_DOC_ID } from "@openbookings/authz/rates-doc";
import { propertyReadiness, readinessEnforced, type ReadinessItem } from "@openbookings/billing/readiness";
import { query as dbQuery, type Queryable } from "@openbookings/db";
import { retrieveConnectAccount } from "@openbookings/stripe";
import { allSectionStatuses } from "@/app/(dashboard)/dashboard/listings/property/_lib/completion";
import { loadEditorData } from "@/app/(dashboard)/dashboard/listings/property/_lib/query";
import type { PropertyEditorData } from "@/app/(dashboard)/dashboard/listings/property/_lib/types";
import { stripePhase, summariseStripeAccount, type StripeAccountLike } from "@/lib/stripe-readiness";
import { storedCompanyProblems } from "@/app/(onboarding)/onboarding/_lib/step-data";
import { companyRules } from "@/lib/onboarding/company-ids";
import { canManageTeamIn } from "@/lib/team/rules";
import {
  checklistProgress,
  checklistRows,
  goLiveBlockers,
  type ChecklistFacts,
  type ChecklistRow,
  type GoLiveBlocker,
  type StripeState,
} from "./checklist";

/**
 * Loads what checklist.ts decides on, for the Overview setup panel and for
 * Go live itself (and the editor's publish switch, through it). Server only.
 */

/** The property's own facts, in one query. `$1` is a property id the caller already checked access to. */
export type PropertyFacts = {
  propertyId: string;
  name: string;
  slug: string;
  organizationId: string | null;
  isActive: boolean;
  /** The account checkout charges on (`properties.stripe_account_id`), as readiness reads it. */
  stripeAccountId: string | null;
  hasActiveRoom: boolean;
  hasPricedRate: boolean;
  ratesConfirmed: boolean;
  touristTaxRules: number;
  cancellationChosen: boolean;
  teamStarted: boolean;
  /** `org_profile.auth_policy ? 'requirePasskey'`: the team question was answered. */
  teamPasskeysDecided: boolean;
  companyDetailsMissing: boolean;
  /** The details are there but fail the company step's current rules (storedCompanyProblems). */
  companyDetailsInvalid: boolean;
};

type FactsRow = {
  id: string;
  name: string;
  slug: string;
  organization_id: string | null;
  is_active: boolean;
  stripe_account_id: string | null;
  has_active_room: boolean;
  has_priced_rate: boolean;
  rates_confirmed: boolean;
  tourist_tax_rules: number;
  cancellation_chosen: boolean;
  team_started: boolean;
  team_passkeys_decided: boolean;
  company_details_missing: boolean;
  company_legal_name: string | null;
  company_vat: string | null;
  company_registration: string | null;
  company_registration_court: string | null;
  company_tin: string | null;
  company_tin_country: string | null;
  company_country: string | null;
};

const blank = (column: string) => `COALESCE(btrim(${column}), '') = ''`;

export async function loadPropertyFacts(db: Queryable, propertyId: string): Promise<PropertyFacts | null> {
  const { rows } = await db.query(
    `SELECT p.id, p.name, p.slug, p.organization_id, p.is_active,
            NULLIF(btrim(p.stripe_account_id), '') AS stripe_account_id,
            EXISTS (
              SELECT 1 FROM rooms r
               WHERE r.property_id = p.id AND r.is_active AND r.archived_at IS NULL
            ) AS has_active_room,
            EXISTS (
              SELECT 1 FROM rate_plans rp
                JOIN rooms r ON r.id = rp.room_id
               WHERE r.property_id = p.id AND r.is_active AND r.archived_at IS NULL
                 AND rp.is_active AND rp.archived_at IS NULL AND rp.bar_cents > 0
            ) AS has_priced_rate,
            EXISTS (
              SELECT 1 FROM org_consent oc
               WHERE oc.organization_id = p.organization_id AND oc.doc_id = $2
            ) AS rates_confirmed,
            (SELECT count(*) FROM tourist_tax_rules t WHERE t.property_id = p.id)::int AS tourist_tax_rules,
            p.cancellation_tier_set_at IS NOT NULL AS cancellation_chosen,
            (
              (SELECT count(*) FROM "member" m WHERE m."organizationId" = p.organization_id) >= 2
              OR EXISTS (
                SELECT 1 FROM "invitation" i
                 WHERE i."organizationId" = p.organization_id AND i.status = 'pending' AND i."expiresAt" > now()
              )
            ) AS team_started,
            COALESCE(op.auth_policy ? 'requirePasskey', false) AS team_passkeys_decided,
            (
              ${blank("op.tin")}
              OR bp.organization_id IS NULL
              OR ${blank("bp.address_line1")} OR ${blank("bp.postal_code")}
              OR ${blank("bp.city")} OR ${blank("bp.country_code")}
              OR ${blank("bp.kvk_number")}
            ) AS company_details_missing,
            COALESCE(NULLIF(btrim(bp.legal_name), ''), op.legal_entity_name) AS company_legal_name,
            COALESCE(NULLIF(btrim(bp.vat_id), ''), op.vat_number) AS company_vat,
            bp.kvk_number AS company_registration,
            op.registration_court AS company_registration_court,
            op.tin AS company_tin,
            op.tin_country AS company_tin_country,
            bp.country_code AS company_country
       FROM properties p
       LEFT JOIN org_profile op ON op.organization_id = p.organization_id
       LEFT JOIN billing_profiles bp ON bp.organization_id = p.organization_id
      WHERE p.id = $1`,
    [propertyId, RATES_TAX_INCLUSIVE_DOC_ID],
  );
  const row = rows[0] as FactsRow | undefined;
  if (!row) return null;
  const country = row.company_country?.trim() ?? "";
  const tinCountry = row.company_tin_country?.trim() ?? "";
  // Germany: the registration number belongs to a court's register, which guests see too.
  const registration = companyRules(country, tinCountry).registration;
  const courtMissing = registration.kind === "typed" && !!registration.court && !row.company_registration_court?.trim();
  const missing = row.company_details_missing || courtMissing;
  return {
    propertyId: row.id,
    name: row.name,
    slug: row.slug,
    organizationId: row.organization_id,
    isActive: row.is_active,
    stripeAccountId: row.stripe_account_id,
    hasActiveRoom: row.has_active_room,
    hasPricedRate: row.has_priced_rate,
    ratesConfirmed: row.rates_confirmed,
    touristTaxRules: Number(row.tourist_tax_rules),
    cancellationChosen: row.cancellation_chosen,
    teamStarted: row.team_started,
    teamPasskeysDecided: row.team_passkeys_decided,
    companyDetailsMissing: missing,
    companyDetailsInvalid:
      !missing &&
      Object.keys(
        storedCompanyProblems({
          legalName: row.company_legal_name ?? "",
          vatNumber: row.company_vat ?? "",
          registrationNumber: row.company_registration ?? "",
          registrationCourt: row.company_registration_court ?? "",
          tin: row.company_tin ?? "",
          tinCountry,
          registeredAddress: { line1: "-", postalCode: "-", city: "-", countryCode: country },
        }),
      ).length > 0,
  };
}

/** Owner or general manager (member role owner/admin, possibly comma-joined) of the organisation. */
export async function loadCanDecideTeamPasskeys(
  db: Queryable,
  userId: string | undefined,
  organizationId: string | null,
): Promise<boolean> {
  if (!userId || !organizationId) return false;
  const { rows } = await db.query(`SELECT role FROM "member" WHERE "userId" = $1 AND "organizationId" = $2`, [
    userId,
    organizationId,
  ]);
  const role = (rows[0] as { role: string } | undefined)?.role ?? null;
  // Nobody decides for the shared demo organisation (canManageTeamIn).
  return canManageTeamIn(organizationId, role);
}

/**
 * The publish gate's readiness items (`propertyReadiness`), without Stripe:
 * the Stripe block asks Stripe itself. Empty with the gate switched off.
 */
export async function loadReadiness(
  db: Queryable,
  propertyId: string,
  env: Record<string, string | undefined> = process.env,
): Promise<ReadinessItem[]> {
  if (!readinessEnforced(env)) return [];
  const { missing } = await propertyReadiness(db, propertyId);
  return missing.filter((item) => item !== "stripe_account" && item !== "stripe_charges");
}

/**
 * Where the hotel's connected account stands. A slow or failing Stripe is
 * "unknown" (the panel offers "Check again"), never "not connected".
 */
export async function loadStripeState(
  accountId: string | null,
  retrieve: (accountId: string) => Promise<StripeAccountLike>,
  timeoutMs: number,
): Promise<StripeState> {
  if (!accountId) return "no-account";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    const account = await Promise.race([retrieve(accountId), deadline]);
    return account ? stripePhase(summariseStripeAccount(account)) : "unknown";
  } catch {
    return "unknown";
  } finally {
    clearTimeout(timer);
  }
}

export type GoLiveState = {
  propertyId: string;
  hotelName: string;
  isActive: boolean;
  rows: ChecklistRow[];
  progress: { done: number; total: number };
  stripe: StripeState;
  blockers: GoLiveBlocker[];
  /** Q5/P13: for a live hotel this is a notice, not a blocker. */
  companyDetailsMissing: boolean;
  companyDetailsInvalid: boolean;
};

type SessionLike = Parameters<typeof loadEditorData>[0];

export type GoLiveDeps = {
  db: Queryable;
  editorData: (session: SessionLike, propertyId: string) => Promise<PropertyEditorData | null>;
  retrieveAccount: (accountId: string) => Promise<StripeAccountLike>;
  env: Record<string, string | undefined>;
};

const defaultDeps = (): GoLiveDeps => ({
  db: { query: async (text, values) => ({ rows: await dbQuery(text, values) }) },
  editorData: (session, propertyId) => loadEditorData(session, propertyId),
  retrieveAccount: retrieveConnectAccount,
  env: process.env,
});

/**
 * Everything the setup panel shows and Go live decides on, for the current
 * hotel. Null when the user can't read it (loadEditorData checks the session
 * against the current hotel). `stripeTimeoutMs`: the Overview gives Stripe a
 * short deadline; Go live waits longer, as it acts on the answer.
 */
export async function loadGoLiveState(
  session: SessionLike,
  propertyId: string | null,
  opts: { stripeTimeoutMs: number },
  deps: GoLiveDeps = defaultDeps(),
): Promise<GoLiveState | null> {
  if (!propertyId) return null;
  const editor = await deps.editorData(session, propertyId);
  if (!editor) return null;
  const [property, readiness] = await Promise.all([
    loadPropertyFacts(deps.db, propertyId),
    loadReadiness(deps.db, propertyId, deps.env),
  ]);
  if (!property) return null;
  const canDecideTeamPasskeys = await loadCanDecideTeamPasskeys(
    deps.db,
    (session as { user?: { id?: string } }).user?.id,
    property.organizationId,
  );
  const stripe = await loadStripeState(property.stripeAccountId, deps.retrieveAccount, opts.stripeTimeoutMs);

  const facts: ChecklistFacts = {
    sections: allSectionStatuses(editor),
    hasActiveRoom: property.hasActiveRoom,
    hasPricedRate: property.hasPricedRate,
    ratesConfirmed: property.ratesConfirmed,
    touristTaxRules: property.touristTaxRules,
    cancellationChosen: property.cancellationChosen,
    teamStarted: property.teamStarted,
    teamPasskeysDecided: property.teamPasskeysDecided,
    canDecideTeamPasskeys,
    companyDetailsMissing: property.companyDetailsMissing,
    companyDetailsInvalid: property.companyDetailsInvalid,
    readiness,
  };
  const rows = checklistRows(facts);
  return {
    propertyId,
    hotelName: property.name,
    isActive: property.isActive,
    rows,
    progress: checklistProgress(rows),
    stripe,
    blockers: goLiveBlockers(facts, stripe, { enforced: readinessEnforced(deps.env) }),
    companyDetailsMissing: property.companyDetailsMissing,
    companyDetailsInvalid: property.companyDetailsInvalid,
  };
}
