/**
 * The *payload shape* version, not an API version.
 *
 * Bump it when the cached value's shape changes. Every old entry is then
 * orphaned and expires on its own TTL, so a shape change is a deploy rather
 * than a migration or a manual flush — and there is never a window in which
 * new code parses an old-shaped value.
 */
export const CACHE_SCHEMA_VERSION = "v1";

/**
 * The property page payload's own shape version, bumped on its own so a change
 * there doesn't throw away every other cached value as well.
 * p2: money in cents (`bar_cents`, `cot_fee_cents`…); entries cached with
 * euro amounts are never read.
 * p3: each rate's `meals`, `extras` and `other_inclusion`, which the room
 * stage groups rates by; a p2 entry has none and would show every rate as
 * "Room only".
 * p4: each room's `featured_rate` (0074) with its open nights, and each
 * rate's `description`, which the featured card shows; a p3 entry has
 * neither, so a newly featured rate would stay an ordinary card until the
 * entry expired.
 */
const PROPERTY_PAGE_SHAPE = "p4";

/**
 * The key for one property's public listing page.
 *
 * Exported from this package, rather than spelled out at each call site,
 * because `apps/web` reads this key and `apps/business` deletes it. Two string
 * literals in two apps is exactly the kind of thing that drifts.
 *
 * The slug is lowercased because the two sides arrive at it differently: the
 * web page lowercases the URL segment, the business app reads the `slug`
 * column. Normalising here means they cannot disagree.
 */
export function propertyPageKey(slug: string): string {
  return `ob:${CACHE_SCHEMA_VERSION}:prop-page:${PROPERTY_PAGE_SHAPE}:${slug.toLowerCase()}`;
}

/**
 * The key for one property's published reviews (the card and the "show all"
 * panel on its page). Keyed by property id, not slug: reviews belong to the
 * property, and a slug can change.
 */
export function propertyReviewsKey(propertyId: string): string {
  return `ob:${CACHE_SCHEMA_VERSION}:prop-reviews:${REVIEWS_SHAPE}:${propertyId.toLowerCase()}`;
}

/**
 * The reviews payload's own shape version, bumped on its own so a change
 * there doesn't throw away every cached property page as well.
 * r2: each review carries its `replies` (0039).
 */
const REVIEWS_SHAPE = "r2";

/**
 * The key marking that `key` was purged, and when.
 *
 * A purge deletes a key that an in-flight loader is about to write back. The
 * guard is how that loader finds out: it records the moment of the purge, and
 * a loader that started earlier declines to write its now-stale result.
 */
export function purgeGuardKey(key: string): string {
  return `ob:${CACHE_SCHEMA_VERSION}:purged:${key}`;
}
