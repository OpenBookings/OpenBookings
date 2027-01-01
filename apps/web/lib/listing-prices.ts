import {
  calculateTouristTax,
  snapshotTier,
  tierSummary,
  type PropertyCancellationTier,
  type TouristTaxRule,
} from "@openbookings/pricing";
import type { DbRatePlan, DbRoom } from "@/app/p/[hotel_slug]/_components/constants";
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
 * A rate a connected app prices (SiteMinder) never shows our base rate: the
 * hotel no longer keeps it. If tonight can't be booked, it shows the app's
 * price for tonight as "from"; if the app sent no price for tonight, no price
 * at all (`price_per_night_cents: null`). Its `bar_cents` is removed so the
 * page never has it. Managed is what priceTonight says, or where it has no
 * answer (it failed) what the page data says, so a failed priceTonight
 * doesn't bring the base rate back.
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
    rate_plans: room.rate_plans.map((plan): DbRatePlan => {
      const t = tonight[plan.id];
      // priceTonight is live; the page data may be up to an hour old.
      const managed = t ? t.managed === true : plan.managed === true;
      if (managed) {
        // Our own base rate stays off the page.
        const rest: DbRatePlan = { ...plan };
        delete rest.bar_cents;
        if (t?.priceCents == null) return { ...rest, managed: true, price_per_night_cents: null };
        return { ...rest, managed: true, price_per_night_cents: t.priceCents, ...(t.sellable ? {} : { price_from: true }) };
      }
      if (t?.sellable && t.priceCents !== null) return { ...plan, price_per_night_cents: t.priceCents };
      const bar = plan.bar_cents ?? 0;
      const tax = calculateTouristTax(rules, {
        nights: [{ date: today, priceCents: bar }],
        adults: Math.max(1, room.base_occupancy ?? 1),
        children: 0,
        rooms: 1,
      });
      return { ...plan, price_per_night_cents: bar + tax.totalCents, price_from: true };
    }),
  }));
}

/**
 * Each rate's cancellation tier, and what it means in the rules of `policyVersion`. Every active rate
 * is shown, Non-refundable ones whatever their price: Annex B B.4 asks a host
 * to price one below its comparable refundable rate, and recommends 10% less,
 * but no longer hides a rate that isn't. How a Non-refundable rate compares
 * is said on the page only against refundable rates with exactly the same
 * meals (rate-groups), so a saving is never claimed against a different offer.
 */
export function withCancellationTerms(rooms: DbRoom[], tier: PropertyCancellationTier, policyVersion: string): DbRoom[] {
  return rooms.map((room) => ({
    ...room,
    rate_plans: room.rate_plans.map((p) => {
      const cancellation_tier = snapshotTier(tier, p.is_refundable);
      return { ...p, cancellation_tier, cancellation_summary: tierSummary(cancellation_tier, policyVersion) };
    }),
  }));
}
