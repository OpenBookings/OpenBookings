import { queryOne } from "@openbookings/db";
import { retrieveConnectAccount } from "@openbookings/stripe";
import { getOnboardingFacts, isFormerOwner } from "@/lib/onboarding-facts";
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
  /**
   * The Stripe account this wizard created is on a completed organisation.
   * Only rows of wizards finished before completion deleted the row (until
   * migration 0072 removes them).
   */
  wizardFinished: boolean;
}

/** What the onboarding pages need to route a user. */
export interface OnboardingContext {
  /** The wizard in progress, or null: never started, or finished (the row is deleted then). */
  row: OnboardingRow | null;
  /** Member, in any role, of an organisation that finished onboarding. */
  hasCompletedOrg: boolean;
  /** Provisioned an organisation they are no longer a member of (a removed owner, P9). */
  formerOwner: boolean;
}

export interface OnboardingStatus {
  progress: OnboardingProgress;
  stripe: StripeAccountSummary | null;
  onboardingCompleted: boolean;
}

/** The user's wizard row and the facts around it. */
export async function getOnboardingContext(userId: string): Promise<OnboardingContext> {
  const facts = await getOnboardingFacts(userId);
  const [row, formerOwner] = await Promise.all([
    facts.wizard
      ? queryOne<{ step_data: OnboardingStepData | null; sign_request_open: boolean }>(
          `SELECT ho.step_data,
                  EXISTS (
                    SELECT 1 FROM host_agreement_sign_requests r
                    WHERE r.requested_by_user_id = $1 AND r.expires_at > now()
                  ) AS sign_request_open
           FROM host_onboarding ho WHERE ho.user_id = $1`,
          [userId],
        )
      : null,
    // Only matters without a wizard row and without a completed organisation.
    facts.wizard || facts.hasCompletedOrg ? false : isFormerOwner(userId),
  ]);
  return {
    row: facts.wizard
      ? {
          completed_steps: facts.wizard.completedSteps,
          stripe_account_id: facts.wizard.stripeAccountId,
          step_data: row?.step_data ?? {},
          signRequestOpen: row?.sign_request_open ?? false,
          wizardFinished: facts.wizard.finished,
        }
      : null,
    hasCompletedOrg: facts.hasCompletedOrg,
    formerOwner,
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
 * - A wizard in progress: the first step not done (see firstOpenStep). A
 *   member of another completed organisation may be running their own.
 * - No wizard row and a completed organisation: the dashboard (completion
 *   deletes the row).
 * - No wizard row, no completed organisation, but they provisioned one they
 *   were removed from: "no-access". Not a URL: the onboarding index renders
 *   it as a page.
 * - Otherwise: the welcome screen.
 */
export function resolveOnboardingRedirect(ctx: OnboardingContext): string | "no-access" {
  const { row } = ctx;
  // A wizard finished before completion deleted its row.
  if (row?.wizardFinished) return ctx.hasCompletedOrg ? "/dashboard" : "no-access";
  if (row) return stepPath(firstOpenStep(rowProgress(row)));
  if (ctx.hasCompletedOrg) return "/dashboard";
  if (ctx.formerOwner) return "no-access";
  return WELCOME_PATH;
}

/**
 * For a step page: where to send the user instead of `step`, or null when
 * they may be on it. A step ahead of the host's progress sends them to the
 * step they resume on; earlier steps stay open for going back.
 */
export function stepRedirect(ctx: OnboardingContext, step: OnboardingStep): string | "no-access" | null {
  if (!ctx.row || ctx.row.wizardFinished) return resolveOnboardingRedirect(ctx);
  return stepReachable(rowProgress(ctx.row), step) ? null : resolveOnboardingRedirect(ctx);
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

/** Full onboarding status (including live Stripe state) for a user. */
export async function getOnboardingStatus(ctx: OnboardingContext): Promise<OnboardingStatus> {
  const { row } = ctx;
  let stripe: OnboardingStatus["stripe"] = null;
  if (row?.stripe_account_id) {
    stripe = summariseStripeAccount(await retrieveConnectAccount(row.stripe_account_id));
  }

  return {
    progress: row
      ? rowProgress(row, stripe?.detailsSubmitted)
      : { company: "open", hotel: "open", agreement: "open", payments: "none" },
    stripe,
    // Completion deletes the row; a finished row from before that says so itself.
    onboardingCompleted: row ? row.wizardFinished : ctx.hasCompletedOrg,
  };
}
