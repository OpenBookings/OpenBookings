import { sharesFeaturedCard, type FeaturableRate, type OpenNights } from "@openbookings/pricing";
import type { RatePlanRecord } from "./types";

/**
 * The featured rate in the rooms editor (0074): which rates the star lights,
 * and the words for what featuring does. Pure, like derive.ts, so the rate
 * table, the Sheet and the tests say the same thing. The hotel page decides
 * the same twins through the same sharesFeaturedCard (@openbookings/pricing).
 */

function featurable(rate: RatePlanRecord): FeaturableRate {
  return {
    name: rate.name,
    meals: { breakfast: rate.breakfast, lunch: rate.lunch, dinner: rate.dinner },
    extras: rate.extras,
    otherInclusion: rate.otherInclusion,
  };
}

/**
 * The rates that share the featured rate's card on the hotel page: the same
 * offer on the other cancellation terms. Their star shows faded, so the host
 * sees why two rates are lit. Empty when nothing is featured.
 */
export function featuredTwinIds(rates: RatePlanRecord[], featuredRateId: string | null): Set<string> {
  const featured = rates.find((r) => r.id === featuredRateId);
  if (!featured) return new Set();
  return new Set(
    rates.filter((r) => r.id !== featured.id && sharesFeaturedCard(featurable(featured), featurable(r))).map((r) => r.id),
  );
}

/** What the "Feature this rate" switch does, worded for the version that is open. */
export function featureSwitchText(refundable: boolean): string {
  const other = refundable ? "non-refundable" : "free-cancellation";
  return `Show it first on the room's rates, under its own name and description. Its ${other} version joins it. One rate per room.`;
}

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const DAY_YEAR = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** "23 Dec", or "23 Dec 2026" when the dates run into another year than today's. */
function dayLabel(date: string, withYear: boolean): string {
  const [y, m, d] = date.split("-").map(Number);
  return (withYear ? DAY_YEAR : DAY).format(new Date(Date.UTC(y, m - 1, d)));
}

/**
 * When guests see the featured rate, for the note under the switch. Its open
 * nights are counted over the coming year from the property's today, after
 * the rate's booking window: the same nights the hotel page names.
 */
export function featuredWhenText(open: OpenNights | null, { active, today }: { active: boolean; today: string }): string {
  if (!active) return "Shows once this rate is switched on.";
  if (!open) return "Guests don't see it yet: it can't be booked on any night of the coming year.";
  if (open.everyNight) return "Guests see it on any dates: this rate is open every night of the coming year.";
  const withYear = open.first.slice(0, 4) !== today.slice(0, 4) || open.last.slice(0, 4) !== today.slice(0, 4);
  const first = dayLabel(open.first, withYear);
  const last = dayLabel(open.last, withYear);
  if (open.stretches > 1) {
    return `Guests see it on ${open.stretches} stretches between ${first} and ${last}, the nights this rate is open. On other dates the room's other rates come first.`;
  }
  if (open.first === open.last) {
    return `Guests see it on ${first}, the one night this rate is open. On other dates the room's other rates come first.`;
  }
  return `Guests see it from ${first} to ${last}, the nights this rate is open. On other dates the room's other rates come first.`;
}

/** The toast after the star moves: who is featured now, and instead of whom. */
export function featuredToastText(next: RatePlanRecord, previous: RatePlanRecord | null, twins: Set<string>): string {
  if (!previous) return `${next.name} is now featured.`;
  // Its other version was featured: the card guests see doesn't change.
  if (twins.has(next.id)) return `${next.name} is still featured: both versions share the card.`;
  return `${next.name} is now featured, instead of ${previous.name}.`;
}
