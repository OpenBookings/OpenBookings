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

/**
 * One frozen object per kind, so the same answer is the same object on every
 * render: the payments step's completion effect runs once per state, not once
 * per status fetch or re-render.
 */
const VIEWS = {
  connect: Object.freeze({ kind: "connect", poll: false }),
  resume: Object.freeze({ kind: "resume", poll: true }),
  finishing: Object.freeze({ kind: "finishing", poll: false }),
  "waiting-signer": Object.freeze({ kind: "waiting-signer", poll: true }),
  "agreement-needed": Object.freeze({ kind: "agreement-needed", poll: false }),
  done: Object.freeze({ kind: "done", poll: false }),
} as const satisfies Record<PaymentsView["kind"], PaymentsView>;

export function paymentsView(status: OnboardingStatus): PaymentsView {
  if (status.onboardingCompleted) return VIEWS.done;
  if (!status.stripe) return VIEWS.connect;
  if (!status.stripe.detailsSubmitted) return VIEWS.resume;
  switch (status.progress.agreement) {
    case "accepted":
      return VIEWS.finishing;
    case "awaiting-signer":
      return VIEWS["waiting-signer"];
    case "open":
      return VIEWS["agreement-needed"];
  }
}

/** What the host reads when completeOnboarding refuses. */
export function completionErrorMessage(reason: string): string {
  if (reason === "account-taken" || reason === "wrong-owner") {
    return "This Stripe account is already connected to another organisation. Email support and we'll sort it out.";
  }
  return "We couldn't finish setting up your account. Try again in a moment.";
}
