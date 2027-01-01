import type { PoolClient } from "pg";
import type { Queryable } from "@openbookings/db";
import { legalSource } from "@openbookings/legal";
import { DEMO_ORG_ID } from "@openbookings/mode";
import { CONNECT_OWNER_METADATA_KEY, type retrieveConnectAccount } from "@openbookings/stripe";
import { completionBlocker, completionPrecheck, type CompletionBlocker } from "@/lib/onboarding-completion";
import {
  insertAgreementConsentTx,
  missingAgreementEvidenceTx,
  provisionOrganizationTx,
} from "@/lib/provision-organization";
import { agreementsToAccept } from "./agreements";
import { promoteOnboardingToProperty } from "@/app/(onboarding)/onboarding/promotion";
import { summariseStripeAccount } from "@/app/(onboarding)/onboarding/_lib/status";
import { deriveProgress } from "@/app/(onboarding)/onboarding/_lib/progress";
import { acceptances, type Agreements } from "@/app/(onboarding)/onboarding/_lib/host-agreement";
import {
  companyData,
  hotelData,
  validateStep,
  type OnboardingStepData,
} from "@/app/(onboarding)/onboarding/_lib/step-data";

export type CompleteOnboardingDeps = {
  db: Queryable;
  /** Runs `fn` in one transaction. */
  transaction: <T>(fn: (client: PoolClient) => Promise<T>) => Promise<T>;
  retrieveAccount: typeof retrieveConnectAccount;
};

export type CompleteOnboardingResult =
  | { ok: true; organizationId: string | null; alreadyComplete: boolean }
  | {
      ok: false;
      /**
       * A step not done (see completionBlocker), or:
       * - account-taken: the wizard's Stripe account is on an organisation the
       *   user no longer belongs to (a removed owner);
       * - wrong-owner: the Stripe account was created for someone else.
       */
      reason: CompletionBlocker | "account-taken" | "wrong-owner";
    };

/** Keys of the old wizard's legal step that org_consent does not keep. */
const LEGACY_LEGAL_KEYS = ["partnerAgreement", "dpa", "previousAttempts"] as const;

/**
 * Finish onboarding: provision the organisation and materialise the host's
 * property in one transaction, so org + profile + billing profile + owner
 * membership + consent rows + audit event + property land together or not at
 * all, and the wizard's scratchpad row is deleted as the last statement.
 *
 * It runs once Stripe has the host's details (`details_submitted`), not once
 * Stripe has finished its review (decision 19): the host reaches the dashboard
 * while Stripe reviews, and Go live waits for "connected". The current Host
 * Agreement must be accepted, by the host or by the person they asked.
 *
 * Before the row goes, every field of the acceptance must be in org_consent
 * (missingAgreementEvidenceTx); otherwise the whole completion rolls back.
 * Old-wizard records org_consent never kept are archived in audit_log.
 */
export async function completeOnboardingFor(
  deps: CompleteOnboardingDeps,
  user: { id: string; email: string },
): Promise<CompleteOnboardingResult> {
  const userId = user.id;
  const { rows } = await deps.db.query(
    `SELECT step_data, completed_steps FROM host_onboarding WHERE user_id = $1`,
    [userId],
  );
  const row = rows[0] as { step_data: OnboardingStepData; completed_steps: string[] } | undefined;
  const stepData = row?.step_data ?? {};
  const stripeAccountId = stepData.stripe_account_id ?? null;

  if (!row) {
    // The row is deleted when onboarding completes: a second call (a double
    // click, a stale tab) finds the organisation instead.
    const owns = await deps.db.query(
      `SELECT op.organization_id FROM "member" m
         JOIN org_profile op ON op.organization_id = m."organizationId"
        WHERE m."userId" = $1 AND m.role = 'owner' AND op.onboarding_completed_at IS NOT NULL
          AND m."organizationId" <> $2
        LIMIT 1`,
      [userId, DEMO_ORG_ID],
    );
    const org = owns.rows[0] as { organization_id: string } | undefined;
    return org ? { ok: true, organizationId: org.organization_id, alreadyComplete: true } : { ok: false, reason: "company" };
  }

  const completedOrg = stripeAccountId
    ? ((
        await deps.db.query(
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
      ).rows[0] as { caller_is_member: boolean } | undefined)
    : undefined;

  const precheck = completionPrecheck({
    stripeAccountId,
    completedOrg: completedOrg ? { callerIsMember: completedOrg.caller_is_member } : null,
  });
  if (precheck === "already-complete") return { ok: true, organizationId: null, alreadyComplete: true };
  if (precheck === "account-taken") return { ok: false, reason: "account-taken" };

  let detailsSubmitted = false;
  if (precheck === "proceed") {
    const stripeAccount = await deps.retrieveAccount(stripeAccountId!);
    // An account we created is stamped with the user it was created for. One
    // stamped for somebody else must not become this host's payout destination,
    // however its id got into step_data. (Accounts from before the stamp existed
    // carry none and cannot be checked.)
    const boundTo = stripeAccount.metadata?.[CONNECT_OWNER_METADATA_KEY];
    if (boundTo && boundTo !== userId) return { ok: false, reason: "wrong-owner" };
    detailsSubmitted = summariseStripeAccount(stripeAccount).detailsSubmitted;
  }

  // A first look, so a host who isn't done hears why without a transaction.
  const early = checkAnswers(stepData, row.completed_steps, detailsSubmitted, await agreementsToAccept(deps.db));
  if (!early.ok) return early;

  const outcome = await deps.transaction(async (client): Promise<CompleteOnboardingResult> => {
    const txDeps = {
      query: async <T = unknown>(text: string, values?: unknown[]) => (await client.query(text, values)).rows as T[],
      queryOne: async <T = unknown>(text: string, values?: unknown[]) =>
        ((await client.query(text, values)).rows[0] ?? null) as T | null,
    };

    // The wizard row, locked and read again: Stripe took a while, and a draft
    // saved from another tab meanwhile is what gets provisioned (or refused),
    // never answers older than the row about to be deleted.
    const { rows: lockedRows } = await client.query(
      `SELECT step_data, completed_steps FROM host_onboarding WHERE user_id = $1 FOR UPDATE`,
      [userId],
    );
    const locked = lockedRows[0] as { step_data: OnboardingStepData; completed_steps: string[] } | undefined;
    // Another tab finished meanwhile.
    if (!locked) return { ok: true, organizationId: null, alreadyComplete: true };
    const stepData = locked.step_data ?? {};
    // The account Stripe vouched for above must still be the wizard's.
    if ((stepData.stripe_account_id ?? null) !== stripeAccountId) return { ok: false, reason: "payments" };
    // The lock of an announcement, shared: either this host is there to get
    // its email, or they have accepted what it announces.
    if (legalSource("host-agreement") === "db") await client.query(`SELECT pg_advisory_xact_lock_shared(hashtext('legal:host-agreement'))`);
    const answers = checkAnswers(stepData, locked.completed_steps, detailsSubmitted, await agreementsToAccept(client));
    if (!answers.ok) return answers;
    const { company, legal, accepted } = answers;

    const provisionInput = {
      userId,
      company: { ...company, vies: companyData(stepData).vies },
      legal,
      stripeAccountId,
      billingEmail: user.email,
    };
    const provisioned = await provisionOrganizationTx(client, provisionInput);
    const orgId = provisioned.organizationId;
    if (orgId === DEMO_ORG_ID) throw new Error("Refusing to complete onboarding into the demo organisation");

    // An organisation the user already owned got no consent rows from
    // provisioning; the acceptance must be on it before the row goes.
    for (const record of provisioned.alreadyProvisioned ? accepted : []) {
      if ((await missingAgreementEvidenceTx(client, orgId, record)).includes("row")) await insertAgreementConsentTx(client, orgId, provisionInput, record);
    }

    const result = await promoteOnboardingToProperty({ userId, userEmail: user.email, stepData }, txDeps);
    // A promotion that could not run is not a reason to trap the host in the
    // wizard — they finished it. The editor's empty state picks up from here.
    if (!result.created && result.reason !== "already-owns-property") {
      console.error("[onboarding] property promotion skipped", { userId, reason: result.reason });
    }

    // promoteOnboardingToProperty predates the org model and only sets
    // owner_user_id. Link the host's properties to the org they now own;
    // scoped to NULL so a re-run never moves a property between orgs.
    await client.query(
      `UPDATE properties SET organization_id = $1 WHERE owner_user_id = $2 AND organization_id IS NULL`,
      [orgId, userId],
    );

    // The completion flag the wall reads.
    await client.query(
      `UPDATE org_profile SET onboarding_completed_at = NOW()
        WHERE organization_id = $1 AND onboarding_completed_at IS NULL`,
      [orgId],
    );

    // Evidence first: the row about to go is the acceptance's other copy.
    for (const record of accepted) {
      const missing = await missingAgreementEvidenceTx(client, orgId, record);
      if (missing.length > 0) {
        throw new Error(`Acceptance of ${record.docId} not fully recorded (${missing.join(", ")}); onboarding not completed`);
      }
    }
    const legacy = Object.fromEntries(
      LEGACY_LEGAL_KEYS.filter((key) => legal[key] !== undefined).map((key) => [key, legal[key]]),
    );
    if (Object.keys(legacy).length > 0) {
      await client.query(
        `INSERT INTO audit_log (action, actor_user_id, organization_id, detail)
         VALUES ('onboarding.scratchpad-archived', $1, $2, $3)`,
        [userId, orgId, JSON.stringify({ "legal-n-boring": legacy })],
      );
    }

    // The scratchpad goes with the wizard (owner decision). Its
    // onboarding_completed_at column is no longer written (P7).
    await client.query(`DELETE FROM host_agreement_sign_requests WHERE requested_by_user_id = $1`, [userId]);
    await client.query(`DELETE FROM host_onboarding WHERE user_id = $1`, [userId]);
    return { ok: true, organizationId: orgId, alreadyComplete: false };
  });

  return outcome;
}

/**
 * Whether the wizard's answers are complete, valid and accepted: every step
 * done (Stripe's part as `detailsSubmitted` says), both forms valid, the
 * Host Agreement accepted, the announced one too.
 */
function checkAnswers(stepData: OnboardingStepData, completedSteps: string[], detailsSubmitted: boolean, agreements: Agreements) {
  const progress = deriveProgress({ stepData, completedSteps, detailsSubmitted, agreements });
  const blocker = completionBlocker(progress);
  if (blocker) return { ok: false as const, reason: blocker };

  const company = validateStep("company", companyData(stepData));
  if (!company.ok || !validateStep("hotel", hotelData(stepData)).ok) return { ok: false as const, reason: "company" as const };
  const legal = stepData["legal-n-boring"] ?? {};
  return { ok: true as const, company: company.data, legal, accepted: acceptances(legal) };
}
