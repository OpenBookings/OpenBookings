import { queryOne } from "@openbookings/db";
import { retrieveConnectAccount } from "@openbookings/stripe";
import { getOnboardingFacts } from "@/lib/onboarding-facts";
import type { StripeAccountSummary } from "@/lib/stripe-readiness";
import { WELCOME_PATH, stepPath, type OnboardingStep } from "../steps";
import { deriveProgress, firstOpenStep, stepReachable, type OnboardingProgress } from "./progress";
import type { OnboardingStepData } from "./step-data";

export interface OnboardingRow {
  completed_steps: string[];
  stripe_account_id: string | null;
  step_data: OnboardingStepData;
  /** An unexpired request to someone else to accept the Host Agreement. */
  signRequestOpen: boolean;
  /** The Stripe account this wizard created is on a completed organisation. */
  wizardFinished: boolean;
  /** Member, in any role, of an organisation that finished onboarding. */
  hasCompletedOrg: boolean;
}

export interface OnboardingStatus {
  progress: OnboardingProgress;
  stripe: StripeAccountSummary | null;
  onboardingCompleted: boolean;
}

/** The user's wizard row with its completion facts, or null if they never started the wizard. */
export async function getOnboardingRow(userId: string): Promise<OnboardingRow | null> {
  const facts = await getOnboardingFacts(userId);
  if (!facts.wizard) return null;
  const row = await queryOne<{ step_data: OnboardingStepData | null; sign_request_open: boolean }>(
    `SELECT ho.step_data,
            EXISTS (
              SELECT 1 FROM host_agreement_sign_requests r
              WHERE r.requested_by_user_id = $1 AND r.expires_at > now()
            ) AS sign_request_open
     FROM host_onboarding ho WHERE ho.user_id = $1`,
    [userId],
  );
  return {
    completed_steps: facts.wizard.completedSteps,
    stripe_account_id: facts.wizard.stripeAccountId,
    step_data: row?.step_data ?? {},
    signRequestOpen: row?.sign_request_open ?? false,
    wizardFinished: facts.wizard.finished,
    hasCompletedOrg: facts.hasCompletedOrg,
  };
}

/** The row's progress, without asking Stripe (payments is then `none` or `started`). */
export function rowProgress(row: OnboardingRow, detailsSubmitted?: boolean | null): OnboardingProgress {
  return deriveProgress({
    stepData: row.step_data,
    completedSteps: row.completed_steps,
    signRequestOpen: row.signRequestOpen,
    detailsSubmitted,
  });
}

/**
 * Where /onboarding sends the user.
 *
 * - The wizard finished: the dashboard, or "no-access" when the user no
 *   longer belongs to any completed organisation (an owner who was removed).
 *   "no-access" is not a URL: the onboarding index renders it as a page.
 * - No wizard row yet: the welcome screen.
 * - Otherwise the first step not done (see firstOpenStep).
 */
export function resolveOnboardingRedirect(row: OnboardingRow | null): string | "no-access" {
  if (row?.wizardFinished) return row.hasCompletedOrg ? "/dashboard" : "no-access";
  if (!row) return WELCOME_PATH;
  return stepPath(firstOpenStep(rowProgress(row)));
}

/**
 * For a step page: where to send the user instead of `step`, or null when
 * they may be on it. A step ahead of the host's progress sends them to the
 * step they resume on; earlier steps stay open for going back.
 */
export function stepRedirect(row: OnboardingRow | null, step: OnboardingStep): string | "no-access" | null {
  if (!row || row.wizardFinished) return resolveOnboardingRedirect(row);
  return stepReachable(rowProgress(row), step) ? null : resolveOnboardingRedirect(row);
}

/** The parts of a connected account that decide whether it is ready for bookings. */
export function summariseStripeAccount(
  account: Awaited<ReturnType<typeof retrieveConnectAccount>>,
): StripeAccountSummary {
  return {
    accountId: account.id,
    currentlyDue: account.requirements?.currently_due ?? [],
    eventuallyDue: account.requirements?.eventually_due ?? [],
    chargesEnabled: account.charges_enabled ?? false,
    payoutsEnabled: account.payouts_enabled ?? false,
    detailsSubmitted: account.details_submitted ?? false,
  };
}

/** Full onboarding status (including live Stripe state) for a row. */
export async function getOnboardingStatus(row: OnboardingRow | null): Promise<OnboardingStatus> {
  let stripe: OnboardingStatus["stripe"] = null;
  if (row?.stripe_account_id) {
    stripe = summariseStripeAccount(await retrieveConnectAccount(row.stripe_account_id));
  }

  return {
    progress: row
      ? rowProgress(row, stripe?.detailsSubmitted)
      : { company: "open", hotel: "open", agreement: "open", payments: "none" },
    stripe,
    onboardingCompleted: row?.wizardFinished ?? false,
  };
}
