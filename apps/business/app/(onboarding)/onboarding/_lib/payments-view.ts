import type { OnboardingStatus } from "./status";

/**
 * What the payments step shows, from the onboarding status (the old verify
 * step's states, decision 19: Stripe having the details is enough to finish;
 * its review goes on while the host is on the dashboard). Pure.
 *
 * - connect: no Stripe account yet.
 * - resume: an account, and Stripe still needs details.
 * - finishing: Stripe has the details and the agreement is accepted.
 * - waiting-signer: Stripe has the details; someone else was asked to accept.
 * - agreement-needed: Stripe has the details; nobody accepted or was asked.
 * - done: onboarding is complete; the dashboard.
 *
 * `poll`: whether the status can change without the host doing anything here.
 */
export type PaymentsView =
  | { kind: "connect" | "finishing" | "agreement-needed" | "done"; poll: false }
  | { kind: "resume" | "waiting-signer"; poll: true };

export function paymentsView(status: OnboardingStatus): PaymentsView {
  if (status.onboardingCompleted) return { kind: "done", poll: false };
  if (!status.stripe) return { kind: "connect", poll: false };
  if (!status.stripe.detailsSubmitted) return { kind: "resume", poll: true };
  switch (status.progress.agreement) {
    case "accepted":
      return { kind: "finishing", poll: false };
    case "awaiting-signer":
      return { kind: "waiting-signer", poll: true };
    case "open":
      return { kind: "agreement-needed", poll: false };
  }
}

/** What the host reads when completeOnboarding refuses. */
export function completionErrorMessage(reason: string): string {
  if (reason === "account-taken" || reason === "wrong-owner") {
    return "This Stripe account is already connected to another organisation. Email support and we'll sort it out.";
  }
  return "We couldn't finish setting up your account. Try again in a moment.";
}
