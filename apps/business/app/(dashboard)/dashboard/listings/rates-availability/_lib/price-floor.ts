import { parseEuroInput } from "@openbookings/pricing/money";

/**
 * Prices on sale are above zero. A zero base rate is how a rate made in the
 * Rooms editor says "not priced yet", and a zero night override is never what
 * a host meant: both are refused, on the server and before staging.
 */
export const BASE_RATE_ABOVE_ZERO = "Enter a base rate above 0";
export const NIGHT_PRICE_ABOVE_ZERO = "Enter a price above 0";

/** `parseEuroInput`, then the floor: what the grid may stage as a night's price. */
export function parseNightPrice(raw: string): { ok: true; cents: number } | { ok: false; error: string } {
  const parsed = parseEuroInput(raw);
  if (parsed.ok && parsed.cents < 1) return { ok: false, error: NIGHT_PRICE_ABOVE_ZERO };
  return parsed;
}
