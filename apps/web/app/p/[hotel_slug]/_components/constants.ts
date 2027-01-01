import type { CancellationTier, OpenNights, OpenRun, RateMeals } from "@openbookings/pricing";

export const NAV_SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "rooms",    label: "Rooms" },
  { id: "policies", label: "Policies" },
  { id: "location", label: "Location" },
  { id: "book",     label: "Footnote" },
] as const;

export const AMENITIES_PREVIEW = 10;
export const PILLS_PER_ROW = 5;

// ── DB-backed types ────────────────────────────────────────────────────────────

type DbAmenityItem = { label: string; icon: string };
export type DbAmenityCategory = { label: string; items: DbAmenityItem[] };

export type DbRatePlan = {
  id: string;
  name: string;
  /** The host's words under the rate's name; the featured card shows its first two lines. Absent on demo data. */
  description?: string | null;
  /**
   * The host's rate per night, in cents. Removed at render time
   * (withAllInPrices) from a plan a connected app prices: the hotel no longer
   * keeps it, so guests must never see it.
   */
  bar_cents?: number;
  currency: string;
  /** true = follows the property's cancellation tier; false = Non-refundable. */
  is_refundable: boolean;
  meal_plan: string | null;
  /** The meals the rate includes: the room stage groups rates by them (rate-groups). */
  meals: RateMeals;
  /** Extras the rate includes (`parking`, `spa_access`…); any make it a package. */
  extras: string[];
  /** The host's own words for anything else the rate includes; also makes it a package. */
  other_inclusion: string | null;
  /** Set at render time by withCancellationTerms. */
  cancellation_tier?: CancellationTier;
  cancellation_summary?: string;
  /**
   * What the guest pays, in cents, for one night from today, all-in: the rate with its
   * overrides and modifiers, plus tourist tax. Set at render time by
   * withAllInPrices; absent on demo data. Null: no price to show (a plan a
   * connected app prices, which it sent no price for tonight).
   */
  price_per_night_cents?: number | null;
  /**
   * Tonight can't be booked on this rate: `price_per_night_cents` is the base
   * rate (on a managed plan, tonight's price from the app), shown as "from".
   */
  price_from?: boolean;
  /**
   * A connected app (SiteMinder) prices this plan. From the page data, and
   * confirmed live by priceTonight at render time.
   */
  managed?: boolean;
};

export type DbRoom = {
  id: string;
  name: string;
  description: string | null;
  room_type: string | null;
  bed_type: string | null;
  size_sqm: number | null;
  max_occupancy: number | null;
  /** How many one unit sleeps. Absent on demo data. */
  max_adults?: number;
  max_children?: number;
  /** Guests the base rate is for. The listing's all-in price is quoted at this. */
  base_occupancy?: number;
  /** Per extra guest per night, in cents; null = not charged (0040). Absent on demo data. */
  extra_adult_fee_cents?: number | null;
  extra_child_fee_cents?: number | null;
  /** Cots and extra beds per unit (0 = not offered) and their fee per night in cents, paid at the hotel. */
  cots_max?: number;
  cot_fee_cents?: number | null;
  extra_beds_max?: number;
  extra_bed_fee_cents?: number | null;
  /** False: one unit takes a cot or an extra bed, not both. */
  cot_and_extra_bed_together?: boolean;
  images: string[];
  rate_plans: DbRatePlan[];
  tags: string[];
  /**
   * The rate the host features on this room (0074), when it is on sale, with
   * the runs of nights no closure covers (cached, so they may start a day
   * early) and its booking window. Absent on demo data.
   */
  featured_rate?: {
    id: string;
    min_advance_booking: number | null;
    max_advance_booking: number | null;
    open_runs: OpenRun[];
  } | null;
  /**
   * Set at render time by withFeaturedRates: the featured rate and the nights
   * it can be booked over the coming year from today (null: none, so it is
   * not featured without dates).
   */
  featured?: { rateId: string; open: OpenNights | null } | null;
};
