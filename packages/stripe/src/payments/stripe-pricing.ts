import { formatCents } from "@openbookings/pricing/money";

/**
 * Stripe's standard fee for a card payment from the EEA: 1.5% of the payment
 * plus €0.25. Stripe charges it directly to the host's Stripe account; we add
 * nothing to it. The homepage example, the cost calculator and onboarding read
 * it from here so they can't drift from each other.
 *
 * No Stripe SDK import here: client components can use this module through
 * `@openbookings/stripe/stripe-pricing`.
 */
export const STRIPE_STANDARD_EEA_PERCENT_BPS = 150;
/** The fixed part of Stripe's standard EEA card fee, in cents. */
export const STRIPE_STANDARD_EEA_FIXED_CENTS = 25;

/** Stripe's standard EEA card fee on a payment, in whole cents (half up). */
export function stripeStandardFeeCents(totalCents: number): number {
  if (!Number.isInteger(totalCents) || totalCents < 0) {
    throw new Error(`Total must be a whole, non-negative amount in minor units, got ${totalCents}`);
  }
  const percentPart = Math.floor((totalCents * STRIPE_STANDARD_EEA_PERCENT_BPS + 5_000) / 10_000);
  return percentPart + STRIPE_STANDARD_EEA_FIXED_CENTS;
}

/** "1.5% + €0.25". */
export const STRIPE_STANDARD_EEA_LABEL = `${STRIPE_STANDARD_EEA_PERCENT_BPS / 100}% + ${formatCents(
  STRIPE_STANDARD_EEA_FIXED_CENTS,
)}`;
