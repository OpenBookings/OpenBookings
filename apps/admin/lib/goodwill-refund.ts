import { parseEuroInput } from "@openbookings/pricing/money";

/**
 * The goodwill refund staff filled in: the room price as typed, in cents (blank
 * is nothing), and whether the tourist tax that is left goes back. Null when
 * unreadable or nothing at all.
 */
export function goodwillRefund(typed: unknown): { roomPriceCents: number; touristTax: boolean } | null {
  const { roomPrice, touristTax } = (typed ?? {}) as Record<string, unknown>;
  if (typeof roomPrice !== "string" || typeof touristTax !== "boolean") return null;
  const parsed = roomPrice.trim() === "" ? { ok: true as const, cents: 0 } : parseEuroInput(roomPrice);
  if (!parsed.ok || (parsed.cents === 0 && !touristTax)) return null;
  return { roomPriceCents: parsed.cents, touristTax };
}
