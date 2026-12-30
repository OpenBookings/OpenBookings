import type { RefundParts } from "@openbookings/db/booking-lifecycle";
import { parseEuroInput } from "@openbookings/pricing/money";

function part(typed: unknown): number | null {
  if (typeof typed !== "string") return null;
  if (typed.trim() === "") return 0;
  const parsed = parseEuroInput(typed);
  return parsed.ok ? parsed.cents : null;
}

/** The room price and tourist tax staff typed for a goodwill refund, in cents; null when unreadable or nothing at all. */
export function goodwillParts(amounts: unknown): RefundParts | null {
  const { roomPrice, touristTax } = (amounts ?? {}) as Record<string, unknown>;
  const roomPriceCents = part(roomPrice);
  const touristTaxCents = part(touristTax);
  if (roomPriceCents === null || touristTaxCents === null || roomPriceCents + touristTaxCents === 0) return null;
  return { roomPriceCents, touristTaxCents };
}
