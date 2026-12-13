import { sameMeals, type RateMeals } from "./cancellation";

/**
 * A featured rate (rooms.featured_rate_plan_id, 0074): the one rate per room
 * a host stars so the hotel page shows it first, under its own name and
 * description. Featuring changes the order only, never a price or a saving
 * claim, so no money rule depends on it.
 *
 * The hotel page (apps/web rate-groups) and the rooms dashboard (apps/business)
 * both ask through here which rates share the featured card, and over which
 * nights the featured rate is open, so the host sees what guests see.
 */

/** What deciding "the same rate on other cancellation terms" needs to know. */
export type FeaturableRate = {
  name: string;
  meals: RateMeals;
  /** Extra keys such as `parking` (rate_plans.extras). */
  extras: readonly string[];
  /** The host's own words for anything else the rate includes. */
  otherInclusion: string | null;
};

const words = (s: string | null) => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Does `other` join the featured rate's card? It does when it is the same
 * offer, whatever its cancellation terms: the same name, the same meals, the
 * same extras and the same own words. That is how a host sells one deal with
 * and without free cancellation, and the guest sees both lines on one card,
 * compared with each other only, as on every other card.
 */
export function sharesFeaturedCard(featured: FeaturableRate, other: FeaturableRate): boolean {
  if (words(featured.name) !== words(other.name)) return false;
  if (!sameMeals(featured.meals, other.meals)) return false;
  if (words(featured.otherInclusion) !== words(other.otherInclusion)) return false;
  const a = [...new Set(featured.extras)].sort();
  const b = [...new Set(other.extras)].sort();
  return a.length === b.length && a.every((key, i) => key === b[i]);
}

/** A run of open nights, first and last night included, as YYYY-MM-DD. */
export type OpenRun = readonly [first: string, last: string];

/** When a rate can be booked over the coming year. */
export type OpenNights = {
  /** The first and last open night, YYYY-MM-DD. */
  first: string;
  last: string;
  /** How many separate runs of open nights lie between them. */
  stretches: number;
  /** Open on every night of the window: there are no dates worth naming. */
  everyNight: boolean;
};

/** How far ahead the featured rate's open nights are looked at: the coming year. */
export const FEATURED_RATE_WINDOW_DAYS = 365;

const DAY_MS = 86_400_000;

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The open nights a guest can book from `today` on, within the coming year
 * (FEATURED_RATE_WINDOW_DAYS), given the runs the database found (nights no
 * closure of the rate or its room covers). The rate's own booking window
 * narrows it: "book at least N days before" moves the first night, "at most N
 * days ahead" the last. Null when no night is left, so nothing is featured.
 *
 * The runs may start before `today` or end after the window, as the hotel
 * page caches them for up to a day; they are cut to the window here.
 */
export function openNightsWithin(
  runs: readonly OpenRun[],
  opts: { today: string; minAdvanceDays?: number | null; maxAdvanceDays?: number | null; days?: number },
): OpenNights | null {
  const days = opts.days ?? FEATURED_RATE_WINDOW_DAYS;
  const windowFirst = opts.today;
  const windowLast = addDays(opts.today, days - 1);
  const from = addDays(opts.today, Math.max(0, opts.minAdvanceDays ?? 0));
  const to = opts.maxAdvanceDays == null ? windowLast : minDate(windowLast, addDays(opts.today, opts.maxAdvanceDays));

  const cut: [string, string][] = [];
  for (const [first, last] of [...runs].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const a = first > from ? first : from;
    const b = last < to ? last : to;
    if (a > b) continue;
    // Runs that touch (one ends the night before the next starts) are one stretch.
    const prev = cut[cut.length - 1];
    if (prev && addDays(prev[1], 1) >= a) prev[1] = b > prev[1] ? b : prev[1];
    else cut.push([a, b]);
  }
  if (cut.length === 0) return null;

  const first = cut[0][0];
  const last = cut[cut.length - 1][1];
  return { first, last, stretches: cut.length, everyNight: cut.length === 1 && first === windowFirst && last === windowLast };
}

function minDate(a: string, b: string): string {
  return a < b ? a : b;
}
