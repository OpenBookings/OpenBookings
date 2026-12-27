import Stripe from 'stripe';

/** Also what webhooks are sent in: see self-host/scripts/stripe-webhooks.ts. */
export const STRIPE_API_VERSION = '2026-12-16.endive';

let _stripe: Stripe | undefined;

function getInstance(): Stripe {
  if (!_stripe) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error('STRIPE_SECRET_KEY is not set');
    _stripe = new Stripe(key, { apiVersion: STRIPE_API_VERSION });
  }
  return _stripe;
}

export const stripe = new Proxy({} as Stripe, {
  get(_, prop) {
    return Reflect.get(getInstance(), prop as string);
  },
});