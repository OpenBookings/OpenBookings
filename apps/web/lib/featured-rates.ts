import { openNightsWithin } from "@openbookings/pricing";
import type { DbRoom } from "@/app/p/[hotel_slug]/_components/constants";

/**
 * Each room's featured rate (0074), with the nights it can be booked over the
 * coming year from the property's `today`. The page caches the open runs for
 * up to a day, so "today" is applied here, at render, like the all-in prices
 * (withAllInPrices). The room stage shows the featured card without dates
 * only when there is a night left; with dates, only when the quote offers it.
 */
export function withFeaturedRates(rooms: DbRoom[], today: string): DbRoom[] {
  return rooms.map((room) => {
    const rate = room.featured_rate;
    if (!rate || !room.rate_plans.some((plan) => plan.id === rate.id)) return { ...room, featured: null };
    const open = openNightsWithin(rate.open_runs, {
      today,
      minAdvanceDays: rate.min_advance_booking,
      maxAdvanceDays: rate.max_advance_booking,
    });
    return { ...room, featured: { rateId: rate.id, open } };
  });
}
