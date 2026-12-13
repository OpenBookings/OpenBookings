import {
  calculateTouristTax,
  snapshotTier,
  type PropertyCancellationTier,
  type TouristTaxRule,
} from "@openbookings/pricing";
import type { DbRoom } from "@/app/p/[hotel_slug]/_components/constants";
import type { TonightPrice } from "@/lib/booking/quote";

/**
 * The listing page shows a price per night before the guest has picked dates
 * or guests. It is still the all-in price: one night from today at the
 * property, at the room's base occupancy, as the stay quote prices it
 * (`priceTonight`: overrides, modifiers and tourist tax). A rate that can't
 * be booked tonight (sold out, closed, a minimum stay…), or wasn't priced,
 * shows its base rate with the tourist tax in force today instead, marked
 * `price_from`: the page says "from". Search and checkout price the real
 * stay exactly.
 *
 * Worked out at render time rather than cached with the page data, so a
 * tourist tax rule or override that starts tomorrow applies from tomorrow.
 */
export function withAllInPrices(
  rooms: DbRoom[],
  rules: TouristTaxRule[],
  today: string,
  tonight: Record<string, TonightPrice> = {},
): DbRoom[] {
  return rooms.map((room) => ({
    ...room,
    rate_plans: room.rate_plans.map((plan) => {
      const t = tonight[plan.id];
      if (t?.sellable) return { ...plan, price_per_night_cents: t.priceCents };
      const tax = calculateTouristTax(rules, {
        nights: [{ date: today, priceCents: plan.bar_cents }],
        adults: Math.max(1, room.base_occupancy ?? 1),
        children: 0,
        rooms: 1,
      });
      return { ...plan, price_per_night_cents: plan.bar_cents + tax.totalCents, price_from: true };
    }),
  }));
}

/**
 * Each rate's cancellation tier, as the room stage words it. Every active rate
 * is shown, Non-refundable ones whatever their price: Annex B B.4 asks a host
 * to price one below its comparable refundable rate, and recommends 10% less,
 * but no longer hides a rate that isn't. How a Non-refundable rate compares
 * is said on the page only against refundable rates with exactly the same
 * meals (rate-groups), so a saving is never claimed against a different offer.
 */
export function withCancellationTerms(rooms: DbRoom[], tier: PropertyCancellationTier): DbRoom[] {
  return rooms.map((room) => ({
    ...room,
    rate_plans: room.rate_plans.map((p) => ({ ...p, cancellation_tier: snapshotTier(tier, p.is_refundable) })),
  }));
}
