import type { RefundParts } from "@openbookings/db/booking-lifecycle";

/**
 * What the hotel can still refund, per part, as the server caps it (`fit` in
 * booking-lifecycle/plan.ts). More room price refunded than was paid (tourist
 * tax counted as room price, before the two were kept apart) comes off the tax,
 * so the two parts always add up to what is left on the booking.
 */
export function refundLeft(paid: RefundParts, refunded: RefundParts): RefundParts {
  const roomPrice = paid.roomPriceCents - refunded.roomPriceCents;
  const touristTax = paid.touristTaxCents - refunded.touristTaxCents;
  const total = Math.max(0, roomPrice + touristTax);
  return {
    roomPriceCents: Math.min(Math.max(0, roomPrice), total),
    touristTaxCents: Math.min(Math.max(0, touristTax), total),
  };
}

/** What the hotel refunds when it cancels these rooms: all they cost, up to what is left of each part. */
export function cancelRefundCents(left: RefundParts, rooms: { paidCents: number; touristTaxCents: number }[]): number {
  const touristTax = rooms.reduce((sum, r) => sum + r.touristTaxCents, 0);
  const roomPrice = rooms.reduce((sum, r) => sum + r.paidCents, 0) - touristTax;
  return Math.min(left.roomPriceCents, roomPrice) + Math.min(left.touristTaxCents, touristTax);
}
