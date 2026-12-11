"use server";

import { getServerSession } from "@/lib/auth";
import { query, queryOne, withTransaction } from "@openbookings/db";
import { DEMO_ORG_ID } from "@openbookings/mode";
import { headers } from "next/headers";
import { CONNECT_OWNER_METADATA_KEY, createConnectAccount, retrieveConnectAccount } from "@openbookings/stripe";
import { provisionOrganizationTx } from "@/lib/provision-organization";
import { completionPrecheck } from "@/lib/onboarding-completion";
import { isStripeAccountReady } from "@/lib/stripe-readiness";
import { promoteOnboardingToProperty } from "./promotion";
import { summariseStripeAccount } from "./_lib/status";
import { MIN_HOTEL_ROOMS } from "@openbookings/authz/host-onboarding";
import { checkRateLimit } from "@/lib/rateLimit";
import { checkCompanyVat, type CompanyVatCheck } from "@/lib/onboarding/vat-check";
import {
  changedAgreementFields,
  companyData,
  euPropertyCountry,
  hotelData,
  isClientStep,
  parseDraft,
  validateStep,
  type ClientStep,
  type CoreInfoLocationData,
  type CoreInfoTextData,
  type LegalNBoringData,
  type OnboardingStepData,
} from "./_lib/step-data";
import { hostAgreementUrl } from "@openbookings/authz/host-agreement";
import { decideHostAgreementSignature, isCurrentHostAgreement } from "./_lib/host-agreement";
import { deriveProgress } from "./_lib/progress";
import { requestIp, writeAgreementRecord } from "@/lib/onboarding/agreement-record";
import { sendAgreementCopy } from "@/lib/mailing/host-agreement-copy";
import {
  cancelSignRequest,
  createSignRequest,
  openSignRequest,
  resendSignRequest,
  type OpenSignRequest,
  type SignRequestResult,
} from "@/lib/onboarding/sign-requests";
import { signRequestDeps } from "@/lib/onboarding/sign-request-deps";

export type { CoreInfoLocationData, CoreInfoTextData, LegalNBoringData, OnboardingStepData };

async function getSession() {
  const session = await getServerSession();
  if (!session) throw new Error("Unauthenticated");
  return session;
}

/** The nested object of each step, merged field by field rather than replaced. */
const NESTED_KEY: Record<ClientStep, string> = { company: "registeredAddress", hotel: "address" };

/**
 * Merge `values` into the user's `step` and, with `complete`, mark the step
 * finished. Atomic in SQL, so a draft saved on blur and the server's own write
 * to the same step (the VIES answer) never overwrite each other. Not exported,
 * so it is not a server action.
 */
async function mergeStep(
  userId: string,
  step: ClientStep,
  values: Record<string, unknown>,
  complete: boolean,
): Promise<void> {
  await query(
    `INSERT INTO host_onboarding (user_id, completed_steps, step_data)
     VALUES ($1, CASE WHEN $5 THEN ARRAY[$2::text] ELSE ARRAY[]::text[] END, jsonb_build_object($2::text, $3::jsonb))
     ON CONFLICT (user_id) DO UPDATE SET
       completed_steps = CASE WHEN $5 THEN (
         SELECT array_agg(DISTINCT elem ORDER BY elem)
         FROM unnest(array_append(host_onboarding.completed_steps, $2::text)) AS elem
       ) ELSE host_onboarding.completed_steps END,
       step_data = host_onboarding.step_data || jsonb_build_object(
         $2::text,
         COALESCE(host_onboarding.step_data -> $2::text, '{}'::jsonb) || $3::jsonb
         || CASE WHEN $3::jsonb ? $4::text
              THEN jsonb_build_object(
                $4::text,
                COALESCE(host_onboarding.step_data -> $2::text -> $4::text, '{}'::jsonb) || ($3::jsonb -> $4::text)
              )
              ELSE '{}'::jsonb
            END
       )`,
    [userId, step, JSON.stringify(values), NESTED_KEY[step], complete],
  );
}

/**
 * Whether the user already owns an organisation that finished onboarding. Such
 * a user has nothing left to set up (provisioning would hand them that same
 * organisation again), so wizard writes are refused: a stale tab saving a
 * draft must not recreate the scratchpad completeOnboarding deleted.
 */
async function ownsCompletedOrg(userId: string): Promise<boolean> {
  const row = await queryOne<{ owns: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM "member" m
       JOIN org_profile op ON op.organization_id = m."organizationId"
       WHERE m."userId" = $1 AND m.role = 'owner'
         AND op.onboarding_completed_at IS NOT NULL
         AND m."organizationId" <> $2
     ) AS owns`,
    [userId, DEMO_ORG_ID],
  );
  return row?.owns ?? false;
}

export type StepActionResult =
  | { ok: true }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

const ALREADY_COMPLETE = "Your onboarding is already complete.";
const LOCKED_MESSAGE = "This is in the Host Agreement you accepted, so it can't be changed here.";

/** The agreement-named fields a company draft or step would change after acceptance. */
function lockedChanges(stepData: OnboardingStepData, next: Record<string, unknown>): Record<string, string> {
  if (!isCurrentHostAgreement(stepData["legal-n-boring"]?.hostAgreement)) return {};
  const current = companyData(stepData);
  const merged = {
    legalName: String(next.legalName ?? current.legalName ?? ""),
    fullName: String(next.fullName ?? current.fullName ?? ""),
    roleTitle: String(next.roleTitle ?? current.roleTitle ?? ""),
  };
  return Object.fromEntries(changedAgreementFields(current, merged).map((key) => [key, LOCKED_MESSAGE]));
}

/**
 * Save what the host typed so far on `step`, without finishing it. Backs the
 * rail's "Saved as you go". Also how the welcome screen's Start creates the
 * wizard row: `saveDraft("company", {})`.
 *
 * Callable from the browser, so `step` and `data` are untrusted: only the two
 * form steps are accepted, each parsed to exactly its draft fields.
 */
export async function saveDraft(step: ClientStep, data: unknown): Promise<StepActionResult> {
  const session = await getSession();
  const clean = parseDraft(step, data);
  if (clean === null || !isClientStep(step)) return { ok: false, error: "Invalid onboarding data" };
  if (await ownsCompletedOrg(session.user.id)) return { ok: false, error: ALREADY_COMPLETE };

  if (step === "company") {
    const locked = lockedChanges(await loadStepData(), clean);
    if (Object.keys(locked).length > 0) return { ok: false, error: LOCKED_MESSAGE, fieldErrors: locked };
  }
  await mergeStep(session.user.id, step, clean, false);
  return { ok: true };
}

/**
 * Finish `step` (the form's Continue): the data must be complete and valid.
 *
 * - Company: once the current Host Agreement is accepted, the legal name and
 *   the signer's name and role are fixed, because the acceptance names them.
 * - Hotel: hotels below MIN_HOTEL_ROOMS can't continue (P11); the form offers
 *   to tell support about the hotel instead.
 */
export async function completeStep(step: ClientStep, data: unknown): Promise<StepActionResult> {
  const session = await getSession();
  if (!isClientStep(step)) return { ok: false, error: "Invalid onboarding data" };
  const validated = validateStep(step, data);
  if (!validated.ok) {
    return { ok: false, error: "Some fields need another look.", fieldErrors: validated.fieldErrors };
  }
  if (await ownsCompletedOrg(session.user.id)) return { ok: false, error: ALREADY_COMPLETE };

  if (step === "company") {
    const stepData = await loadStepData();
    const locked = lockedChanges(stepData, validated.data as unknown as Record<string, unknown>);
    if (Object.keys(locked).length > 0) return { ok: false, error: LOCKED_MESSAGE, fieldErrors: locked };

    // The VIES rule holds on the server too: the form checks on blur, but a
    // number nobody checked yet is checked here before the step counts as done.
    const vatNumber = (validated.data as { vatNumber: string }).vatNumber;
    let vies = companyData(stepData).vies;
    if (vies?.vatNumber !== vatNumber) {
      const check = await runVatCheck(session.user.id, vatNumber);
      vies = check.vies;
    }
    if (vies?.vatNumber === vatNumber && !vies.valid) {
      return { ok: false, error: VIES_INVALID_MESSAGE, fieldErrors: { vatNumber: VIES_INVALID_MESSAGE } };
    }
  }
  if (step === "hotel" && (validated.data as { rooms: number }).rooms < MIN_HOTEL_ROOMS) {
    const error = `OpenBookings is for hotels with ${MIN_HOTEL_ROOMS} rooms or more for now.`;
    return { ok: false, error, fieldErrors: { rooms: error } };
  }

  await mergeStep(session.user.id, step, validated.data as unknown as Record<string, unknown>, true);
  return { ok: true };
}

/** Shown when VIES says it doesn't know the number; the form adds a link to email support. */
const VIES_INVALID_MESSAGE = "VIES doesn't know this VAT number.";

/** Checks per user, per window: VIES is a shared public service. */
const VIES_CHECKS_PER_WINDOW = 10;
const VIES_WINDOW_MS = 10 * 60 * 1000;

/**
 * Check `vatNumber` against VIES and keep a definite answer under
 * `company.vies`. Rate-limited per user; over the limit it counts as VIES
 * being unavailable, which does not block. Not exported.
 */
async function runVatCheck(userId: string, vatNumber: string): Promise<CompanyVatCheck> {
  if (!checkRateLimit(`onboarding-vies:${userId}`, VIES_CHECKS_PER_WINDOW, VIES_WINDOW_MS).allowed) {
    return { status: "unavailable" };
  }
  const check = await checkCompanyVat(vatNumber);
  if (check.vies) await mergeStep(userId, "company", { vies: check.vies }, false);
  return check;
}

export type VerifyCompanyVatResult =
  | { ok: true; status: CompanyVatCheck["status"]; viesName: string | null }
  | { ok: false; error: string };

/**
 * The company step's VIES badge: check the VAT number the host typed (Q2).
 * `verified` shows "✓ VIES"; `invalid` blocks Continue with
 * "VIES doesn't know this VAT number"; `unavailable` and `not_configured`
 * don't block.
 */
export async function verifyCompanyVat(vatNumber: string): Promise<VerifyCompanyVatResult> {
  const session = await getSession();
  if (typeof vatNumber !== "string" || vatNumber.length > 50) return { ok: false, error: "Invalid VAT number" };
  if (await ownsCompletedOrg(session.user.id)) return { ok: false, error: ALREADY_COMPLETE };
  const check = await runVatCheck(session.user.id, vatNumber);
  return { ok: true, status: check.status, viesName: check.vies?.name ?? null };
}

/** Load all previously saved step data for the current user. */
export async function loadStepData(): Promise<OnboardingStepData> {
  const session = await getSession();

  const row = await queryOne<{ step_data: OnboardingStepData }>(
    `SELECT step_data FROM host_onboarding WHERE user_id = $1`,
    [session.user.id]
  );

  return row?.step_data ?? {};
}

export type SignHostAgreementResult =
  | { ok: true; signedAt: string; alreadySigned: boolean }
  | { ok: false; error: string };

/**
 * Record that the host accepted the current Host Agreement themselves.
 *
 * The browser only confirms the host is authorised to sign
 * (`{ authorised: true }`). Who signs, in what role and for which company come
 * from the saved company step on the server; the email from the session; the
 * IP from the request. The record keeps the version and where its text was
 * published, and a copy is emailed to the host (from legal@, untracked).
 *
 * Final per version: once this version is accepted, calling again changes
 * nothing (not the date, the IP or the signer) and returns the original
 * record. Accepting a newer version later is a new record. An open request to
 * someone else to accept is withdrawn: the host signed instead.
 *
 * Refused when there is no text to link (a malformed HOST_AGREEMENT_URL):
 * accepting an agreement nobody can read is no agreement.
 */
export async function signHostAgreement(input: { authorised: true }): Promise<SignHostAgreementResult> {
  const session = await getSession();
  if (input?.authorised !== true) {
    return { ok: false, error: "Confirm that you're authorised to sign for the company." };
  }
  if (await ownsCompletedOrg(session.user.id)) return { ok: false, error: ALREADY_COMPLETE };

  const ip = requestIp(await headers());
  const row = await queryOne<{ step_data: OnboardingStepData; completed_steps: string[] }>(
    `SELECT step_data, completed_steps FROM host_onboarding WHERE user_id = $1`,
    [session.user.id],
  );
  const stepData = row?.step_data ?? {};
  const legal = stepData["legal-n-boring"] ?? ({} as LegalNBoringData);

  const company = companyData(stepData);
  const decision = decideHostAgreementSignature(legal, {
    signer: {
      name: company.fullName?.trim() ?? "",
      role: company.roleTitle?.trim() ?? "",
      email: session.user.email,
      via: "self",
      legalCompanyName: company.legalName?.trim() ?? "",
    },
    ip,
    now: new Date(),
    documentUrl: hostAgreementUrl(),
  });

  if (decision.kind === "already-signed") {
    return { ok: true, signedAt: decision.record.signedAt, alreadySigned: true };
  }
  if (decision.kind === "unavailable") {
    return { ok: false, error: "The Host Agreement is not published yet, so it cannot be accepted." };
  }
  // The acceptance names the company and the signer, so that step must be done.
  const progress = deriveProgress({ stepData, completedSteps: row?.completed_steps ?? [] });
  if (progress.company !== "complete") {
    return { ok: false, error: "Finish your company details first." };
  }

  if (!(await writeAgreementRecord(query, session.user.id, decision.data))) {
    const now = (await loadStepData())["legal-n-boring"]?.hostAgreement;
    return { ok: true, signedAt: now?.signedAt ?? decision.record.signedAt, alreadySigned: true };
  }

  // The host accepted themselves: a request to someone else is moot.
  await cancelSignRequest({ db: signRequestDeps().db }, session.user.id);

  // Sent only by the write that recorded the acceptance; never throws.
  await sendAgreementCopy({
    record: { ...decision.record, version: decision.record.version! },
    legalCompanyName: decision.record.legalCompanyName!,
    to: [session.user.email],
  });

  return { ok: true, signedAt: decision.record.signedAt, alreadySigned: false };
}

/** Emails to signers per host per day, requests and resends together. */
const SIGN_REQUEST_SENDS_PER_DAY = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

function sessionHost(session: { user: { name?: string | null; email: string } }) {
  return { name: session.user.name?.trim() || session.user.email, email: session.user.email };
}

export type SignatureRequestResult = SignRequestResult;

/**
 * "Someone else signs": email `signer` ({ name, role, email }) a personal link
 * to accept the Host Agreement for the host's company. Replaces any earlier
 * request. The host can go on to payments meanwhile.
 */
export async function requestSignature(signer: unknown): Promise<SignatureRequestResult> {
  const session = await getSession();
  if (await ownsCompletedOrg(session.user.id)) return { ok: false, error: ALREADY_COMPLETE };
  if (!checkRateLimit(`sign-request:${session.user.id}`, SIGN_REQUEST_SENDS_PER_DAY, DAY_MS).allowed) {
    return { ok: false, error: "That's enough emails for today. Try again tomorrow." };
  }
  return createSignRequest(signRequestDeps(), { userId: session.user.id, host: sessionHost(session), signer });
}

/** Send the request again (with a new link): once per 10 minutes, five emails a day. */
export async function resendSignature(): Promise<SignatureRequestResult> {
  const session = await getSession();
  if (!checkRateLimit(`sign-request:${session.user.id}`, SIGN_REQUEST_SENDS_PER_DAY, DAY_MS).allowed) {
    return { ok: false, error: "That's enough emails for today. Try again tomorrow." };
  }
  return resendSignRequest(signRequestDeps(), { userId: session.user.id, host: sessionHost(session) });
}

/** Withdraw the request; also "I'll sign myself". */
export async function cancelSignature(): Promise<{ ok: true }> {
  const session = await getSession();
  await cancelSignRequest(signRequestDeps(), session.user.id);
  return { ok: true };
}

/** The open request the agreement step shows ("Waiting for {name}"), or null. */
export async function loadSignatureRequest(): Promise<OpenSignRequest | null> {
  const session = await getSession();
  return openSignRequest(signRequestDeps(), session.user.id);
}

/** Create a Stripe Connect account for the host (idempotent — skips if already provisioned). */
export async function provisionStripeAccount(): Promise<string> {
  const session = await getSession();
  const userId = session.user.id;

  const existingRow = await queryOne<{ stripe_account_id: string | null }>(
    `SELECT step_data->>'stripe_account_id' AS stripe_account_id FROM host_onboarding WHERE user_id = $1`,
    [userId]
  );
  if (existingRow?.stripe_account_id) return existingRow.stripe_account_id;

  // The new steps, or what the old wizard saved (a host who started there).
  const stepData = await loadStepData();
  const legalName = companyData(stepData).legalName?.trim();
  const hotelCountry = hotelData(stepData).address?.country;

  if (!legalName) throw new Error("Company step data is missing");

  // The country decides which regulator the account sits under and cannot be
  // changed afterwards, so it is never defaulted.
  if (!hotelCountry) throw new Error("Hotel country is missing");
  const country = euPropertyCountry(hotelCountry);
  if (!country) throw new Error("OpenBookings is only for properties in the EU");

  const accountId = await createConnectAccount({
    email: session.user.email,
    legalCompanyName: legalName,
    country,
    userId,
  });

  await query(
    `INSERT INTO host_onboarding (user_id, completed_steps, step_data)
     VALUES ($1, ARRAY[]::text[], jsonb_build_object('stripe_account_id', $2::text))
     ON CONFLICT (user_id) DO UPDATE SET
       step_data = host_onboarding.step_data || jsonb_build_object('stripe_account_id', $2::text)`,
    [userId, accountId]
  );

  return accountId;
}

/**
 * Mark onboarding as complete: provision the organization and materialise the
 * host's property in the same transaction, so org + profile + owner membership
 * + consent rows + audit event + property land together or not at all. An
 * abandoned or failed completion never leaves partial rows (handoff task 9).
 *
 * Property creation lives in promoteOnboardingToProperty rather than inline:
 * it handles slug collisions and country->timezone mapping, seeds
 * property_content, and is shared with the backfill script. It is given
 * transaction-bound deps so its INSERTs roll back with the org if anything
 * below fails — its ON CONFLICT DO NOTHING is deliberately written to be safe
 * inside a surrounding transaction.
 *
 * This is the only place onboarding is marked complete
 * (`org_profile.onboarding_completed_at`), so it checks for itself what the
 * verify step checks in the browser: the Stripe account must be ready.
 */
export async function completeOnboarding(): Promise<void> {
  const session = await getSession();
  const userId = session.user.id;
  const stepData = await loadStepData();
  const legal = stepData["legal-n-boring"];
  if (!legal) throw new Error("Legal step data is missing");
  if (!isCurrentHostAgreement(legal.hostAgreement)) {
    throw new Error("The current Host Agreement has not been accepted");
  }

  const stripeAccountId =
    (stepData as { stripe_account_id?: string }).stripe_account_id ?? null;
  const completedOrg = stripeAccountId
    ? await queryOne<{ caller_is_member: boolean }>(
        `SELECT EXISTS (
                  SELECT 1 FROM "member" m
                  WHERE m."organizationId" = op.organization_id AND m."userId" = $2
                ) AS caller_is_member
         FROM org_profile op
         WHERE op.stripe_account_id = $1 AND op.onboarding_completed_at IS NOT NULL
         ORDER BY caller_is_member DESC
         LIMIT 1`,
        [stripeAccountId, userId],
      )
    : null;

  const precheck = completionPrecheck({
    stripeAccountId,
    completedOrg: completedOrg && { callerIsMember: completedOrg.caller_is_member },
  });
  if (precheck === "already-complete") return;
  if (precheck === "no-account") throw new Error("Stripe account is missing");
  if (precheck === "account-taken") {
    throw new Error("This Stripe account belongs to an organisation you are no longer part of");
  }

  const stripeAccount = await retrieveConnectAccount(stripeAccountId!);
  // An account we created is stamped with the user it was created for. One
  // stamped for somebody else must not become this host's payout destination,
  // however its id got into step_data. (Accounts from before the stamp existed
  // carry none and cannot be checked.)
  const boundTo = stripeAccount.metadata?.[CONNECT_OWNER_METADATA_KEY];
  if (boundTo && boundTo !== userId) throw new Error("Stripe account belongs to a different user");
  const account = summariseStripeAccount(stripeAccount);
  if (!isStripeAccountReady(account)) throw new Error("Stripe account is not ready yet");

  await withTransaction(async (client) => {
    const txDeps = {
      query: async <T = unknown>(text: string, values?: unknown[]) =>
        (await client.query(text, values)).rows as T[],
      queryOne: async <T = unknown>(text: string, values?: unknown[]) =>
        ((await client.query(text, values)).rows[0] ?? null) as T | null,
    };

    const { organizationId } = await provisionOrganizationTx(client, {
      userId,
      legal,
      stripeAccountId,
    });
    if (organizationId === DEMO_ORG_ID) {
      throw new Error("Refusing to complete onboarding into the demo organisation");
    }

    const result = await promoteOnboardingToProperty(
      { userId, userEmail: session.user.email, stepData },
      txDeps,
    );

    // A promotion that could not run is not a reason to trap the host in the
    // wizard — they finished it. The editor's empty state picks up from here.
    if (!result.created && result.reason !== "already-owns-property") {
      console.error("[onboarding] property promotion skipped", {
        userId,
        reason: result.reason,
      });
    }

    // promoteOnboardingToProperty predates the org model and only sets
    // owner_user_id. Link the host's properties to the org they now own;
    // scoped to NULL so a re-run never moves a property between orgs.
    await client.query(
      `UPDATE properties SET organization_id = $1
        WHERE owner_user_id = $2 AND organization_id IS NULL`,
      [organizationId, userId],
    );

    // The completion flag the wall reads. Set on the organisation returned
    // above, whether it was just created or already existed.
    await client.query(
      `UPDATE org_profile SET onboarding_completed_at = NOW()
        WHERE organization_id = $1 AND onboarding_completed_at IS NULL`,
      [organizationId],
    );

    // Transition dual-write: keeps a rollback to the previous code (which
    // gates on this column) working. Removed with migration 0021.
    await client.query(
      `UPDATE host_onboarding SET onboarding_completed_at = NOW() WHERE user_id = $1`,
      [userId],
    );
  });
}
