import type { RefundParts } from "@openbookings/db/booking-lifecycle";

/** What the hotel refunds when it cancels these rooms: all they cost, up to what is left of each part. */
export function cancelRefundCents(left: RefundParts, rooms: { paidCents: number; touristTaxCents: number }[]): number {
  const touristTax = rooms.reduce((sum, r) => sum + r.touristTaxCents, 0);
  const roomPrice = rooms.reduce((sum, r) => sum + r.paidCents, 0) - touristTax;
  return Math.min(left.roomPriceCents, roomPrice) + Math.min(left.touristTaxCents, touristTax);
}
