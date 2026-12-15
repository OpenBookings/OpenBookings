import { sql } from "@openbookings/db";
import { SEARCH_RADIUS_M } from "./search-params";

/**
 * One row per hotel near the point that has something to sell: an active,
 * unarchived room with an active, unarchived rate plan. No dates, so no
 * prices and no availability; nearest first.
 */
export function buildUndatedSearchQuery(lat: number, lon: number, testing: boolean) {
  return sql`
SELECT
  p.id    AS hotel_id,
  p.name  AS hotel_name,
  p.slug  AS hotel_slug,
  p.city,
  p.country,
  (
    SELECT pi.url
    FROM property_images pi
    WHERE pi.property_id = p.id
    ORDER BY (CASE WHEN pi.group = 'hero-image' THEN 0 ELSE 1 END) ASC, pi.sort_order ASC, pi.created_at ASC
    LIMIT 1
  )       AS hero_image_url,
  ST_Distance(
    p.location::geography,
    ST_SetSRID(ST_MakePoint(${lon}::float, ${lat}::float), 4326)::geography
  )       AS distance_m
FROM properties p
WHERE p.is_active
  AND (NOT p.is_demo OR ${testing})
  AND ST_DWithin(
    p.location::geography,
    ST_SetSRID(ST_MakePoint(${lon}::float, ${lat}::float), 4326)::geography,
    ${SEARCH_RADIUS_M}
  )
  AND EXISTS (
    SELECT 1
    FROM rooms r
    JOIN rate_plans rp
      ON rp.room_id = r.id
     AND rp.is_active
     AND rp.archived_at IS NULL
    WHERE r.property_id = p.id
      AND r.is_active
      AND r.archived_at IS NULL
  )
ORDER BY distance_m;
`;
}
