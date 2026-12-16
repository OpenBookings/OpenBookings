import { applicationFeeCents } from "@openbookings/stripe/fees";
import { DEFAULT_COMMISSION_RATE } from "@openbookings/stripe/commission-rate";
import { stripeStandardFeeCents } from "@openbookings/stripe/stripe-pricing";

/**
 * The worked example on the homepage and in onboarding: one booking of three
 * nights at €120, paid by a standard EEA card. Both show the same numbers
 * because both read them from here.
 */
export const EXAMPLE_NIGHTS = 3;
export const EXAMPLE_NIGHTLY_CENTS = 12000;

export type ExamplePayout = {
  guestPaysCents: number;
  commissionCents: number;
  stripeFeeCents: number;
  youReceiveCents: number;
};

/** How the example booking's payment splits, in cents. */
export function examplePayout(): ExamplePayout {
  const guestPaysCents = EXAMPLE_NIGHTS * EXAMPLE_NIGHTLY_CENTS;
  const commissionCents = applicationFeeCents(guestPaysCents, DEFAULT_COMMISSION_RATE);
  const stripeFeeCents = stripeStandardFeeCents(guestPaysCents);
  return {
    guestPaysCents,
    commissionCents,
    stripeFeeCents,
    youReceiveCents: guestPaysCents - commissionCents - stripeFeeCents,
  };
}

/**
 * What hosts pay in all on the example booking, commission plus Stripe's
 * standard fee, as a whole percent of what the guest pays: the FAQ's
 * "typically around 6%". Read from the example so it moves with either fee.
 */
export function typicalTotalFeePercent(): number {
  const p = examplePayout();
  return Math.round(((p.commissionCents + p.stripeFeeCents) / p.guestPaysCents) * 100);
}
