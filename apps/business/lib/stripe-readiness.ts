/**
 * Whether a host's connected account is ready for bookings, and how far it
 * got. Used in the browser (the payments step) and on the server (Go live), so
 * no server-only imports here.
 */
export type StripeAccountSummary = {
  accountId: string;
  currentlyDue: string[];
  eventuallyDue: string[];
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  /** Stripe has the host's details (`details_submitted`); it may still be reviewing them. */
  detailsSubmitted: boolean;
};

/** The fields of a Stripe account object the summary reads (structural, so no SDK import here). */
export type StripeAccountLike = {
  id: string;
  requirements?: { currently_due?: string[] | null; eventually_due?: string[] | null } | null;
  charges_enabled?: boolean | null;
  payouts_enabled?: boolean | null;
  details_submitted?: boolean | null;
};

/** The parts of a connected account that decide whether it is ready for bookings. */
export function summariseStripeAccount(account: StripeAccountLike): StripeAccountSummary {
  return {
    accountId: account.id,
    currentlyDue: account.requirements?.currently_due ?? [],
    eventuallyDue: account.requirements?.eventually_due ?? [],
    chargesEnabled: account.charges_enabled ?? false,
    payoutsEnabled: account.payouts_enabled ?? false,
    detailsSubmitted: account.details_submitted ?? false,
  };
}

export function isStripeAccountReady(account: StripeAccountSummary): boolean {
  // Both: a host who can take payments but cannot be paid out is not ready.
  return account.currentlyDue.length === 0 && account.chargesEnabled && account.payoutsEnabled;
}

/**
 * Where a connected account stands, as hosts see it (Overview, payments step):
 *
 * - `needs-details`: the host hasn't submitted Stripe's form yet, or Stripe
 *   asks for more now (`currently_due`). The host has something to do.
 * - `under-review`: the details are in and nothing is due, but Stripe hasn't
 *   enabled payments and payouts yet. Nothing for the host to do.
 * - `connected`: ready for bookings (isStripeAccountReady). Go live waits for this.
 *
 * Onboarding completes once the details are submitted (decision 19), so a host
 * reaches the dashboard while Stripe is still reviewing.
 */
export type StripePhase = "needs-details" | "under-review" | "connected";

export function stripePhase(account: StripeAccountSummary): StripePhase {
  if (isStripeAccountReady(account)) return "connected";
  if (!account.detailsSubmitted || account.currentlyDue.length > 0) return "needs-details";
  return "under-review";
}
