import { publicEnv, SELF_HOSTED } from "@openbookings/site-config";

/**
 * OpenBookings' standard commission: 4.5% of the room price including VAT
 * (VAT on our fee included). Never charged on tourist tax, cots or extra beds.
 *
 * A booking charges the rate stored on its property (`properties.commission_rate`),
 * which defaults to this value. Marketing copy, calculators and demo data read
 * it from here so they can't drift from each other. Legal text and docs state
 * the number literally on purpose.
 *
 * Whoever runs their own copy sets theirs with NEXT_PUBLIC_COMMISSION_RATE. It
 * applies to hotels added from then on; a hotel keeps the rate it joined with.
 *
 * No Stripe SDK import here: client components can use this module through
 * `@openbookings/stripe/commission-rate`.
 */
const OPENBOOKINGS_COMMISSION_RATE = 0.045;

/** The database takes the same range (`properties_commission_rate_range`), to four decimals. */
export function parseCommissionRate(value: string | undefined): number {
  if (value === undefined) return OPENBOOKINGS_COMMISSION_RATE;
  const rate = Number(value);
  if (value.trim() === "" || !(rate >= 0 && rate < 0.5) || Math.abs(rate * 10_000 - Math.round(rate * 10_000)) > 1e-6) {
    throw new Error(`NEXT_PUBLIC_COMMISSION_RATE must be a fraction from 0 up to 0.5, such as 0.045 for 4.5%, not "${value}"`);
  }
  return rate;
}

export const DEFAULT_COMMISSION_RATE = SELF_HOSTED
  ? parseCommissionRate(publicEnv("NEXT_PUBLIC_COMMISSION_RATE", process.env.NEXT_PUBLIC_COMMISSION_RATE))
  : OPENBOOKINGS_COMMISSION_RATE;

/**
 * The days' notice OpenBookings gives, by email, before a change to the
 * commission rate takes effect (Host Agreement 4.2 and 11.2). The rate lock on
 * the homepage and its FAQ state it from here; the agreement and the help docs
 * state it literally, and their tests check them against this.
 */
export const COMMISSION_CHANGE_NOTICE_DAYS = 30;

/** A commission rate as a short percentage, e.g. 0.045 → "4.5%". */
export function formatCommissionRate(rate: number = DEFAULT_COMMISSION_RATE): string {
  // Round to 2 decimals of a percent, then drop trailing zeros: 0.045 → "4.5".
  const percent = Number((rate * 100).toFixed(2));
  return `${percent}%`;
}

/** The default rate's label, "4.5%". */
export const DEFAULT_COMMISSION_LABEL = formatCommissionRate(DEFAULT_COMMISSION_RATE);
