"use server";

import { OUTDATED_MESSAGE } from "./_lib/agreement-view";
import { getServerSession } from "@/lib/auth";
import { SMALL_HOTEL_ENQUIRY_ACTION, query, queryOne, withTransaction, type Queryable } from "@openbookings/db";
import { DEMO_ORG_ID } from "@openbookings/mode";
import { headers } from "next/headers";
import { createConnectAccount, retrieveConnectAccount } from "@openbookings/stripe";
import { completeOnboardingFor, type CompleteOnboardingResult } from "@/lib/onboarding/complete";
import { MIN_HOTEL_ROOMS } from "@openbookings/authz/host-onboarding";
import { checkRateLimit } from "@/lib/rateLimit";
import { openSmallHotelEnquiry, smallHotelEnquirySchema } from "@/lib/support/server/small-hotel-enquiry";
import { enquiryOrgId, smallHotelEnquiryDeps } from "@/lib/support/server/small-hotel-enquiry-deps";
import { supportFlags } from "@openbookings/support";
import { checkCompanyVat, logViesCheck, maskVat, type CompanyVatCheck } from "@/lib/onboarding/vat-check";
import {
  companyData,
  compactVat,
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
import { agreementsToAccept } from "@/lib/onboarding/agreements";
import { recordSelfAcceptance } from "@/lib/onboarding/self-accept";
import { clientIp } from "@/lib/client-ip";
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
import { LOCKED_MESSAGE, lockedChanges, mergeStep, writeCompanyStep } from "@/lib/onboarding/wizard-writes";
import { INVALID_DRAFT } from "./_lib/draft-save";

export type { CoreInfoLocationData, CoreInfoTextData, LegalNBoringData, OnboardingStepData };

async function getSession() {
  const session = await getServerSession();
  if (!session) throw new Error("Unauthenticated");
  return session;
}

/** The shared pool as a Queryable, for the wizard writes. */
const pool: Queryable = { query: async (text, values) => ({ rows: await query(text, values) }) };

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
  if (clean === null || !isClientStep(step)) return { ok: false, error: INVALID_DRAFT };
  if (await ownsCompletedOrg(session.user.id)) return { ok: false, error: ALREADY_COMPLETE };

  if (step === "company") {
    // Checked under the row's lock: an acceptance can't land in between.
    const written = await writeCompanyStep(withTransaction, session.user.id, clean, false);
    return written.ok ? written : { ok: false, error: LOCKED_MESSAGE, fieldErrors: written.locked };
  }
  await mergeStep(pool, session.user.id, step, clean, false);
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
    // Early, so a locked field doesn't cost a VIES call; writeCompanyStep
    // checks again under the row's lock.
    const stepData = await loadStepData();
    const locked = lockedChanges(stepData, validated.data as unknown as Record<string, unknown>, await agreementsToAccept(pool));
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
    const written = await writeCompanyStep(
      withTransaction,
      session.user.id,
      validated.data as unknown as Record<string, unknown>,
      true,
    );
    return written.ok ? written : { ok: false, error: LOCKED_MESSAGE, fieldErrors: written.locked };
  }
  if (step === "hotel" && (validated.data as { rooms: number }).rooms < MIN_HOTEL_ROOMS) {
    const error = `OpenBookings is for hotels with ${MIN_HOTEL_ROOMS} rooms or more for now.`;
    return { ok: false, error, fieldErrors: { rooms: error } };
  }

  await mergeStep(pool, session.user.id, step, validated.data as unknown as Record<string, unknown>, true);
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
    logViesCheck({ vat: maskVat(compactVat(vatNumber)), outcome: "rate-limited", reason: `more than ${VIES_CHECKS_PER_WINDOW} checks in the window` });
    return { status: "unavailable" };
  }
  const check = await checkCompanyVat(vatNumber);
  if (check.vies) await mergeStep(pool, userId, "company", { vies: check.vies }, false);
  return check;
}

export type VerifyCompanyVatResult =
  | { ok: true; status: CompanyVatCheck["status"]; viesName: string | null; viesAddress: string | null }
  | { ok: false; error: string };

/**
 * The company step's VIES badge: check the VAT number the host typed (Q2).
 * `verified` shows "✓ VIES" and gives the name and address VIES knows, which
 * the form fills in where the host left them empty; `invalid` blocks Continue with
 * "VIES doesn't know this VAT number"; `unavailable` and `not_configured`
 * don't block.
 */
export async function verifyCompanyVat(vatNumber: string): Promise<VerifyCompanyVatResult> {
  const session = await getSession();
  if (typeof vatNumber !== "string" || vatNumber.length > 50) return { ok: false, error: "Invalid VAT number" };
  if (await ownsCompletedOrg(session.user.id)) return { ok: false, error: ALREADY_COMPLETE };
  const check = await runVatCheck(session.user.id, vatNumber);
  return {
    ok: true,
    status: check.status,
    viesName: check.vies?.valid ? (check.vies.name ?? null) : null,
    viesAddress: check.vies?.valid ? (check.vies.address ?? null) : null,
  };
}

/**
 * "Tell us about your hotel" (P11): a hotel below MIN_HOTEL_ROOMS can't
 * continue, but can tell support about itself. It becomes a host support
 * ticket with a person on it from the start (Roy doesn't answer it), filed
 * under the host's organisation when they have one, and an audit row; three
 * a day per host.
 */
export async function sendSmallHotelEnquiry(input: unknown): Promise<StepActionResult> {
  const session = await getSession();
  const parsed = smallHotelEnquirySchema.safeParse(input);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[issue.path.join(".")] ??= issue.message;
    return { ok: false, error: "Some fields need another look.", fieldErrors };
  }
  if (!supportFlags.chatEnabled) {
    return { ok: false, error: "We can't take messages here right now. Please try again later." };
  }
  if (!checkRateLimit(`small-hotel-enquiry:${session.user.id}`, 3, 24 * 60 * 60 * 1000).allowed) {
    return { ok: false, error: "We have your message already. We'll reply by email." };
  }
  const stepData = await loadStepData();
  const hotel = hotelData(stepData);
  const host = {
    userId: session.user.id,
    name: session.user.name?.trim() || session.user.email,
    email: session.user.email,
    hotelName: hotel.name?.trim() || null,
    country: hotel.address?.country?.trim() || null,
    legalName: companyData(stepData).legalName?.trim() || null,
  };
  try {
    await openSmallHotelEnquiry(
      { enquiry: parsed.data, host, orgId: await enquiryOrgId(session) },
      smallHotelEnquiryDeps(host),
    );
  } catch (err) {
    console.error("[onboarding] small hotel enquiry failed:", err);
    return { ok: false, error: "We couldn't send your message. Please try again." };
  }
  // Deleted after ENQUIRY_NOTE_RETENTION_YEARS by the host-retention job.
  await query(`INSERT INTO audit_log (action, actor_user_id, detail) VALUES ($1, $2, $3)`, [
    SMALL_HOTEL_ENQUIRY_ACTION,
    session.user.id,
    JSON.stringify({ rooms: parsed.data.rooms, city: parsed.data.city }),
  ]);
  return { ok: true };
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
  /** `done`: no other version is left to accept. */
  | { ok: true; signedAt: string; done: boolean }
  /** `outdated`: the page shows another version than there is to accept. */
  | { ok: false; error: string; outdated?: boolean };

/**
 * Record that the host accepted the Host Agreement on the page themselves.
 *
 * The browser only confirms the host is authorised to sign
 * and which version it shows (`{ authorised: true, docId }`). Who signs, in what role and for which company come
 * from the saved company step on the server; the email from the session; the
 * IP from the request. The record keeps the version and where its text was
 * published, and a copy is emailed to the host (from legal@, untracked).
 *
 * Final per version: once this version is accepted, calling again changes
 * nothing (not the date, the IP or the signer) and returns the original
 * record. Accepting a newer version later is a new record. An open request to
 * someone else to accept is withdrawn: the host signed instead.
 *
 * Refused when the page shows a version that isn't there to accept (any more),
 * and when there is no text to link (a malformed HOST_AGREEMENT_URL):
 * accepting an agreement nobody can read is no agreement.
 */
export async function signHostAgreement(input: { authorised: true; docId: string }): Promise<SignHostAgreementResult> {
  const session = await getSession();
  if (input?.authorised !== true) {
    return { ok: false, error: "Confirm that you're authorised to sign for the company." };
  }
  if (await ownsCompletedOrg(session.user.id)) return { ok: false, error: ALREADY_COMPLETE };

  const ip = clientIp(await headers());
  const outcome = await recordSelfAcceptance(withTransaction, {
    userId: session.user.id,
    email: session.user.email,
    ip,
    now: new Date(),
    docId: String(input.docId),
  });
  if (outcome.kind === "already-signed") return { ok: true, signedAt: outcome.signedAt, done: outcome.done };
  if (outcome.kind === "outdated") return { ok: false, error: OUTDATED_MESSAGE, outdated: true };
  if (outcome.kind === "unavailable") {
    return { ok: false, error: "The Host Agreement is not published yet, so it cannot be accepted." };
  }
  if (outcome.kind === "company-incomplete") return { ok: false, error: "Finish your company details first." };
  const record = outcome.record;

  // The host accepted themselves: a request to someone else is moot.
  await cancelSignRequest({ db: signRequestDeps().db }, session.user.id);

  // Sent only by the write that recorded the acceptance; never throws.
  await sendAgreementCopy({
    record: { ...record, version: record.version! },
    legalCompanyName: record.legalCompanyName!,
    to: [session.user.email],
  });

  return { ok: true, signedAt: record.signedAt, done: outcome.done };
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

/**
 * Create a Stripe Connect account for the host (idempotent — skips if already provisioned).
 *
 * Two clicks, two tabs or a retry must never open two accounts. The create is
 * keyed on the user (`connect-account:<userId>`): Stripe answers a repeated
 * key with the first account, and a request that arrives while the first is
 * still running gets a 409 that the SDK retries until it has that answer. The
 * write keeps an id that is already saved, so the stored id never changes.
 *
 * No database connection or transaction is held while Stripe answers: a slow
 * reply would otherwise outlast `idle_in_transaction_session_timeout` and
 * lose the id of an account Stripe did create.
 */
export async function provisionStripeAccount(): Promise<string> {
  const session = await getSession();
  const userId = session.user.id;

  const row = await queryOne<{ step_data: OnboardingStepData }>(
    `SELECT step_data FROM host_onboarding WHERE user_id = $1`,
    [userId]
  );
  const stepData = row?.step_data ?? {};
  if (stepData.stripe_account_id) return stepData.stripe_account_id;

  // The new steps, or what the old wizard saved (a host who started there).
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

  const saved = await queryOne<{ stripe_account_id: string }>(
    `INSERT INTO host_onboarding (user_id, completed_steps, step_data)
     VALUES ($1, ARRAY[]::text[], jsonb_build_object('stripe_account_id', $2::text))
     ON CONFLICT (user_id) DO UPDATE SET
       step_data = host_onboarding.step_data || jsonb_build_object(
         'stripe_account_id',
         COALESCE(host_onboarding.step_data->>'stripe_account_id', $2::text)
       )
     RETURNING step_data->>'stripe_account_id' AS stripe_account_id`,
    [userId, accountId]
  );

  return saved?.stripe_account_id ?? accountId;
}

/**
 * Finish onboarding once every step is done and Stripe has the host's details
 * (decision 19; Stripe may still be reviewing them). Provisions the
 * organisation and the property in one transaction and deletes the wizard
 * row; see lib/onboarding/complete.ts. This is the only place onboarding is
 * marked complete (`org_profile.onboarding_completed_at`).
 */
export async function completeOnboarding(): Promise<CompleteOnboardingResult> {
  const session = await getSession();
  return completeOnboardingFor(
    {
      db: { query: async (text, values) => ({ rows: await query(text, values) }) },
      transaction: withTransaction,
      retrieveAccount: retrieveConnectAccount,
    },
    { id: session.user.id, email: session.user.email },
  );
}
