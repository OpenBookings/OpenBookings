import type { OnboardingProgress } from "@/app/(onboarding)/onboarding/_lib/progress";

/**
 * Whether completeOnboarding() may go ahead, before it asks Stripe whether
 * the host's details are submitted (see completionBlocker).
 *
 * `completedOrg` is the organisation that already finished onboarding with the
 * wizard's Stripe account, if any. Someone who is no longer a member of it is
 * a removed owner: completing again would provision them a second
 * organisation on the same account.
 */
export type CompletionPrecheck = "proceed" | "already-complete" | "no-account" | "account-taken";

export function completionPrecheck(input: {
  stripeAccountId: string | null;
  completedOrg: { callerIsMember: boolean } | null;
}): CompletionPrecheck {
  if (!input.stripeAccountId) return "no-account";
  if (input.completedOrg) return input.completedOrg.callerIsMember ? "already-complete" : "account-taken";
  return "proceed";
}

/**
 * Which step still stands between the host and a finished onboarding, or null.
 * Payments counts once Stripe has the host's details (decision 19): the
 * dashboard opens while Stripe reviews them, and Go live waits for "connected".
 * An agreement still waiting for someone else's acceptance blocks.
 */
export type CompletionBlocker = "company" | "hotel" | "agreement" | "payments";

export function completionBlocker(progress: OnboardingProgress): CompletionBlocker | null {
  if (progress.company !== "complete") return "company";
  if (progress.hotel !== "complete") return "hotel";
  if (progress.agreement !== "accepted") return "agreement";
  if (progress.payments !== "submitted") return "payments";
  return null;
}
