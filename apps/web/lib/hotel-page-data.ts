import * as Sentry from "@sentry/nextjs";
import { cached, propertyPageKey } from "@openbookings/cache";
import { getDb, openRunsSql, sql } from "@openbookings/db";
import { MANAGED_PROPERTY_SQL } from "@openbookings/db/apps";
import { isTestingMode } from "@openbookings/demo";
import { FEATURED_RATE_WINDOW_DAYS, type TouristTaxRule } from "@openbookings/pricing";
import type { DbRoom } from "@/app/p/[hotel_slug]/_components/constants";
import { buildHeroQuery, type HotelPageData } from "./hotel-page-query";

/** One `amenities` row as the page groups it; the grouping itself stays in the page. */
interface RawAmenity {
  label: string;
  icon: string;
  category: string;
  sort_order: number;
}

/**
 * Everything the listing page needs, in one cacheable value.
 *
 * The query results are stored verbatim rather than pre-shaped. The
 * page's amenity grouping is presentational and cheap, and caching its output
 * would tie the cached shape to a rendering decision.
 */
export interface PropertyPagePayload {
  hotel: HotelPageData;
  amenities: RawAmenity[];
  rooms: DbRoom[];
  /**
   * Raw rules, not prices: the page works out the all-in price when it
   * renders (see withAllInPrices), and uses these for the base-rate "from"
   * price where tonight can't be booked. Optional because entries cached
   * before tourist tax existed do not have it.
   */
  touristTaxRules?: TouristTaxRule[];
}

/**
 * Freshness is an hour rather than a minute because every write that changes
 * this page purges the key (see apps/business/lib/purge-property-page.ts), so
 * the TTL is a backstop, not the invalidation mechanism.
 *
 * The physical TTL is a day: the gap above freshness is the window in which a
 * stale copy can absorb a Neon cold start instead of erroring.
 *
 * An absence is cached for a minute only. It exists to stop a crawler walking
 * invented slugs from running the page query per 404, not to remember 404s.
 */
export const PROPERTY_PAGE_TTL = {
  freshSeconds: Number(process.env.CACHE_TTL_PROPERTY_PAGE_S) || 3600,
  maxAgeSeconds: Number(process.env.CACHE_MAX_AGE_PROPERTY_PAGE_S) || 86400,
  missFreshSeconds: Number(process.env.CACHE_TTL_PROPERTY_PAGE_MISS_S) || 60,
};

/**
 * The featured rate's open nights, from yesterday on and a few nights past
 * the year: a cached page is read for up to a day, and "today" depends on the
 * property's zone, so the window is cut to the property's today at render.
 */
/** A rate's base price as the page shows it. GREATEST skips a room without a lowest price (NULL). */
const FROM_CENTS = sql.raw(
  "(CASE WHEN rp.bar_cents > 0 THEN GREATEST(rp.bar_cents, r.min_price_cents) ELSE rp.bar_cents END)",
);

const FEATURED_OPEN_RUNS = sql.raw(openRunsSql("f.id", "r.id", "CURRENT_DATE - 1", FEATURED_RATE_WINDOW_DAYS + 3));

/**
 * The whole page in one statement: the hero row, plus the amenities and rooms
 * as JSON aggregates correlated on its id.
 *
 * This used to be three statements in a `Promise.all`. On a pool with no idle
 * connection — which is most cache misses on a quiet site — each of the three
 * checked out its own fresh connection, and a fresh connection to Neon costs
 * 100–900ms of TLS and auth (more if the compute is waking). One statement
 * needs one connection, so a single warm one is enough to skip the handshake
 * entirely. Sentry reported the old shape as an N+1 on `pg-pool.connect`
 * (OPENBOOKINGS-GUESTS-A).
 *
 * The payload must keep the values the three queries produced, because the
 * cache stores it and the components render it as-is. Moving rows into JSON
 * changes one of them: `size_sqm` is numeric, which `pg` hands back as a
 * string ("35.0") and JSON would turn into a number (35), so it is cast to
 * text. Every other field is text, uuid, an integer, a text array or already
 * JSON, and reaches the caller unchanged.
 *
 * An inactive or unknown slug, or a demo hotel with testing off, yields no
 * hero row, and therefore no row at all.
 *
 * Exported for its DB test (hotel-page-data.db.test.ts) only.
 */
export function buildPropertyPageQuery(slug: string) {
  return sql`
  WITH hero AS (${buildHeroQuery(slug, isTestingMode())})
  SELECT
    hero.*,
    (
      SELECT COALESCE(json_agg(json_build_object(
        'label', a.label,
        'icon', a.icon,
        'category', a.category,
        'sort_order', a.sort_order
      ) ORDER BY a.category, a.sort_order, a.label), '[]'::json)
      FROM amenities a
      JOIN property_amenities pa ON pa.amenity_id = a.id
      WHERE pa.property_id = hero.id
    ) AS page_amenities,
    (
      SELECT COALESCE(json_agg(json_build_object(
        'id', r.id,
        'name', r.name,
        'description', r.description,
        'room_type', r.room_type,
        'bed_type', r.bed_type,
        'size_sqm', r.size_sqm::text,
        'max_adults', r.max_adults,
        'max_children', r.max_children,
        'base_occupancy', r.base_occupancy,
        -- What goes on top of the rate (0040): extra guests are prepaid, cots
        -- and extra beds are paid at the hotel. Fees are cents.
        'extra_adult_fee_cents', r.extra_adult_fee_cents::int,
        'extra_child_fee_cents', r.extra_child_fee_cents::int,
        'cots_max', r.cots_max,
        'cot_fee_cents', r.cot_fee_cents::int,
        'extra_beds_max', r.extra_beds_max,
        'extra_bed_fee_cents', r.extra_bed_fee_cents::int,
        'cot_and_extra_bed_together', r.cot_and_extra_bed_together,
        'images', COALESCE(
          (SELECT json_agg(ri.url ORDER BY ri.sort_order ASC, ri.created_at ASC)
           FROM room_images ri WHERE ri.room_id = r.id),
          '[]'::json
        ),
        'rate_plans', COALESCE(
          (SELECT json_agg(json_build_object(
            'id', rp.id,
            'name', rp.name,
            -- Shown on the featured card, under the rate's name.
            'description', rp.description,
            -- Never under the room's lowest price (0080), which itself stays off
            -- the page. A rate without a price yet keeps 0.
            'bar_cents', ${FROM_CENTS},
            'currency', rp.currency,
            'is_refundable', rp.is_refundable,
            -- A connected app prices it: the listing never shows bar_cents
            -- (withAllInPrices). priceTonight confirms it live.
            'managed', ${sql.raw(MANAGED_PROPERTY_SQL)},
            -- The rate's own meals, worded as the stay quote words them (mealPlan).
            'meal_plan', CASE
              WHEN rp.includes_breakfast AND rp.includes_lunch AND rp.includes_dinner THEN 'Full board'
              WHEN rp.includes_breakfast AND rp.includes_dinner THEN 'Half board'
              WHEN rp.includes_breakfast AND rp.includes_lunch THEN 'Breakfast and lunch included'
              WHEN rp.includes_lunch AND rp.includes_dinner THEN 'Lunch and dinner included'
              WHEN rp.includes_breakfast THEN 'Breakfast included'
              WHEN rp.includes_lunch THEN 'Lunch included'
              WHEN rp.includes_dinner THEN 'Dinner included'
            END,
            -- The room stage groups rates by their meals and puts a rate with
            -- anything beyond meals under Packages (rate-groups).
            'meals', json_build_object(
              'breakfast', rp.includes_breakfast,
              'lunch', rp.includes_lunch,
              'dinner', rp.includes_dinner
            ),
            'extras', rp.extras,
            'other_inclusion', rp.other_inclusion
          ) ORDER BY ${FROM_CENTS} ASC)
          FROM rate_plans rp WHERE rp.room_id = r.id AND rp.is_active = true AND rp.archived_at IS NULL),
          '[]'::json
        ),
        -- The rate the host features on this room (0074), only while it is on
        -- sale, with the nights it is open (withFeaturedRates cuts them to
        -- the coming year from the property's today at render time).
        'featured_rate', (
          SELECT json_build_object(
            'id', f.id,
            'min_advance_booking', f.min_advance_booking,
            'max_advance_booking', f.max_advance_booking,
            'open_runs', ${FEATURED_OPEN_RUNS}
          )
          FROM rate_plans f
          WHERE f.id = r.featured_rate_plan_id AND f.room_id = r.id
            AND f.is_active AND f.archived_at IS NULL
        ),
        'tags', COALESCE(
          (SELECT array_agg(a.label ORDER BY a.sort_order ASC, a.label ASC)
           FROM room_amenities ra JOIN amenities a ON a.id = ra.amenity_id
           WHERE ra.room_id = r.id),
          ARRAY[]::text[]
        )
      ) ORDER BY r.sort_order, r.name), '[]'::json)
      FROM rooms r
      WHERE r.property_id = hero.id AND r.is_active = true AND r.archived_at IS NULL
    ) AS page_rooms,
    (
      SELECT COALESCE(json_agg(json_build_object(
        'effectiveFrom', t.effective_from::text,
        'charges', t.charges,
        'childrenExempt', t.children_exempt,
        'infantsTaxed', t.infants_taxed,
        'taxesUnstayedNights', t.taxes_unstayed_nights,
        'maxNights', t.max_nights
      ) ORDER BY t.effective_from), '[]'::json)
      FROM tourist_tax_rules t
      WHERE t.property_id = hero.id
    ) AS page_tourist_tax_rules
  FROM hero
`;
}

type PropertyPageRow = HotelPageData & {
  page_amenities: RawAmenity[];
  page_rooms: DbRoom[];
  page_tourist_tax_rules: TouristTaxRule[];
};

/** One round trip, so one connection; see buildPropertyPageQuery. */
async function loadFromDb(slug: string): Promise<PropertyPagePayload | null> {
  const result = await getDb().execute<PropertyPageRow>(buildPropertyPageQuery(slug));
  const row = result.rows[0] ?? null;
  // `null` is the caller's 404 *and* the cache's negative entry. Returning the
  // amenities and rooms of a property that does not exist would be worse than
  // useless — it would be cached.
  if (!row) return null;

  const { page_amenities, page_rooms, page_tourist_tax_rules, ...hotel } = row;
  return {
    hotel,
    amenities: page_amenities,
    rooms: page_rooms,
    touristTaxRules: page_tourist_tax_rules,
  };
}

/**
 * The listing page's data, from Redis when it can be and Postgres when it
 * cannot. Returns `null` for a slug with no active property.
 */
export function getHotelPage(slug: string): Promise<PropertyPagePayload | null> {
  return cached<PropertyPagePayload>(propertyPageKey(slug), () => loadFromDb(slug), {
    ...PROPERTY_PAGE_TTL,
    // Testing mode shows demo hotels, which a normal deploy must not serve
    // from a shared cache, and demo data changes under the tester's hands.
    // So testing mode neither reads nor writes the cache.
    ...(isTestingMode() ? { redis: null } : {}),
    onError: (error, ctx) =>
      Sentry.captureException(error, {
        tags: { area: "cache", surface: "property-page", phase: ctx.phase },
        extra: { key: ctx.key },
      }),
  });
}
