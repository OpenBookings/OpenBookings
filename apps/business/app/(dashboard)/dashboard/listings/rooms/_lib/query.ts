import { FEATURED_RATE_WINDOW_DAYS, type OpenRun, type PropertyCancellationTier } from "@openbookings/pricing";
import { CURRENT_PROPERTY_SQL, getPropertyScopedDb, type SessionLike } from "@openbookings/authz";
import { getPool, openRunsSql } from "@openbookings/db";
import { policyInForce } from "@openbookings/legal";
import { RATE_EXTRA_KEYS, type RateExtraKey } from "./constants";
import { amenitiesFromLegacy, bedsFromLegacyLabel, normaliseBeds } from "./derive";
import type {
  RatePlanRecord,
  RoomEditorData,
  RoomListItem,
  RoomPhotoRecord,
  RoomStatus,
} from "./types";

/**
 * The Rooms editor's read layer. Bound to the current hotel through
 * getPropertyScopedDb, like the Property editor and R&A: `$1` is the user,
 * `$2` the current hotel, and no room or rate id from the URL reaches SQL
 * without being joined back to both.
 *
 * `size_sqm` is numeric and node-postgres hands numerics back as strings, so
 * it crosses into the domain through `num`. `bar_cents` is not shown as a price
 * to edit here: it says whether R&A has priced the rate yet, and it is what the
 * Sheet compares a Non-refundable rate on (Annex B B.4).
 */

const num = (v: string | null): number | null => (v === null ? null : Number(v));

/**
 * The property-scoped query pair: `$1` the user, `$2` the current hotel. Taken
 * as a parameter only so the DB-backed tests can run the loaders inside their
 * own transaction; callers leave it to the default.
 */
type PropertyDb = Pick<ReturnType<typeof getPropertyScopedDb>, "query" | "queryOne">;

function statusOf(row: { is_active: boolean; archived_at: string | null }): RoomStatus {
  if (row.archived_at) return "archived";
  return row.is_active ? "published" : "draft";
}

// ─────────────────────────────────────────────
// Rooms index
// ─────────────────────────────────────────────

interface IndexRow {
  id: string;
  name: string;
  size_sqm: string | null;
  bed_config: unknown;
  bed_type: string | null;
  total_units: number;
  is_active: boolean;
  archived_at: string | null;
  sort_order: number;
  cover_url: string | null;
  active_rates: number;
}

export interface RoomsIndexData {
  property: { id: string; name: string };
  rooms: RoomListItem[];
}

/** The current hotel's rooms; null without a current hotel, like the Property page. */
export async function loadRoomsIndex(
  session: SessionLike,
  propertyId: string | null,
  db?: PropertyDb,
): Promise<RoomsIndexData | null> {
  if (!propertyId) return null;
  const host = db ?? getPropertyScopedDb(session, propertyId);
  const property = await host.queryOne<{ id: string; name: string }>(
    `SELECT p.id, p.name FROM properties p WHERE ${CURRENT_PROPERTY_SQL}`,
  );
  if (!property) return null;

  const rows = await host.query<IndexRow>(
    `SELECT
       r.id, r.name, r.size_sqm, r.bed_config, r.bed_type, r.total_units,
       r.is_active, r.archived_at, r.sort_order,
       (SELECT ri.url FROM room_images ri
        WHERE ri.room_id = r.id
        ORDER BY ri.sort_order, ri.created_at
        LIMIT 1) AS cover_url,
       (SELECT COUNT(*)::int FROM rate_plans rp
        WHERE rp.room_id = r.id AND rp.is_active AND rp.archived_at IS NULL) AS active_rates
     FROM rooms r
     JOIN properties p ON p.id = r.property_id
     WHERE ${CURRENT_PROPERTY_SQL}
       AND r.archived_at IS NULL
     ORDER BY r.sort_order, r.name`,
  );

  return {
    property,
    rooms: rows.map((r) => {
      const beds = normaliseBeds(r.bed_config);
      return {
        id: r.id,
        name: r.name,
        sizeM2: num(r.size_sqm),
        beds,
        // Only when there are no counts: then the free-text label is still
        // what guests see.
        legacyBedLabel: Object.keys(beds).length === 0 ? r.bed_type : null,
        units: r.total_units,
        activeRates: r.active_rates,
        coverUrl: r.cover_url,
        status: statusOf(r) === "published" ? "published" : "draft",
        sortOrder: r.sort_order,
      };
    }),
  };
}

// ─────────────────────────────────────────────
// Room editor
// ─────────────────────────────────────────────

interface RoomRow {
  id: string;
  property_id: string;
  property_name: string;
  cancellation_tier: PropertyCancellationTier;
  name: string;
  description: string | null;
  size_sqm: string | null;
  bed_config: unknown;
  bed_type: string | null;
  max_adults: number;
  max_children: number;
  total_units: number;
  base_occupancy: number;
  extra_adult_fee_cents: number | null;
  extra_child_fee_cents: number | null;
  cots_max: number;
  cot_fee_cents: number | null;
  extra_beds_max: number;
  extra_bed_fee_cents: number | null;
  cot_and_extra_bed_together: boolean;
  min_price_cents: number | null;
  amenity_keys: string[] | null;
  featured_amenity_keys: string[];
  sort_order: number;
  is_active: boolean;
  archived_at: string | null;
  featured_rate_plan_id: string | null;
  /** Today where the property is, YYYY-MM-DD. */
  today: string;
}

interface CollectionsRow {
  photos: RoomPhotoRecord[] | null;
  rates: RateRow[] | null;
  legacy_amenities: string[] | null;
}

interface RateRow {
  id: string;
  room_id: string;
  name: string;
  description: string | null;
  includes_breakfast: boolean;
  includes_lunch: boolean;
  includes_dinner: boolean;
  extras: string[] | null;
  other_inclusion: string | null;
  min_advance_booking: number | null;
  max_advance_booking: number | null;
  is_refundable: boolean;
  is_active: boolean;
  priced: boolean;
  /** bigint as text; see `num`. */
  bar_cents: string;
  sort_order: number;
  open_runs: OpenRun[] | null;
}

function toRateRecord(r: RateRow): RatePlanRecord {
  return {
    id: r.id,
    roomId: r.room_id,
    name: r.name,
    description: r.description,
    breakfast: r.includes_breakfast,
    lunch: r.includes_lunch,
    dinner: r.includes_dinner,
    extras: (r.extras ?? []).filter((k): k is RateExtraKey =>
      (RATE_EXTRA_KEYS as string[]).includes(k),
    ),
    otherInclusion: r.other_inclusion,
    minAdvanceDays: r.min_advance_booking ?? 0,
    maxAdvanceDays: r.max_advance_booking,
    refundable: r.is_refundable,
    active: r.is_active,
    priced: r.priced,
    barCents: Number(r.bar_cents),
    sortOrder: r.sort_order,
    openRuns: r.open_runs ?? [],
  };
}

/**
 * The columns `RateRow` needs, for every query that builds one. `p` must be
 * the rate's property: its open nights start from today where it is.
 */
const RATE_COLUMNS = `
  rp.id, rp.room_id, rp.name, rp.description,
  rp.includes_breakfast, rp.includes_lunch, rp.includes_dinner,
  rp.extras, rp.other_inclusion, rp.min_advance_booking, rp.max_advance_booking,
  rp.is_refundable, rp.is_active, (rp.bar_cents > 0) AS priced, rp.bar_cents, rp.sort_order,
  ${openRunsSql("rp.id", "rp.room_id", "(now() AT TIME ZONE p.timezone)::date", FEATURED_RATE_WINDOW_DAYS)} AS open_runs`;

/**
 * Two queries, for the same reason the Property editor uses two: the second
 * fans out three collections as aggregates, and joining them into the first
 * would multiply the room row by photos × rates.
 *
 * Returns null for an archived room as well as an unknown one: an archived
 * room is not editable, and saying so differently would confirm it exists. A
 * room of another hotel than the current one is unknown too.
 */
export async function loadRoomEditor(
  session: SessionLike,
  propertyId: string | null,
  roomId: string,
  db?: PropertyDb,
): Promise<RoomEditorData | null> {
  if (!propertyId || !/^[0-9a-f-]{36}$/i.test(roomId)) return null;
  const host = db ?? getPropertyScopedDb(session, propertyId);

  const room = await host.queryOne<RoomRow>(
    `SELECT
       r.id, r.property_id, p.name AS property_name, p.cancellation_tier,
       r.name, r.description, r.size_sqm, r.bed_config, r.bed_type,
       r.max_adults, r.max_children, r.total_units, r.base_occupancy,
       -- bigint comes back as a string from node-postgres
       r.extra_adult_fee_cents::int, r.extra_child_fee_cents::int, r.cots_max, r.cot_fee_cents::int,
       r.extra_beds_max, r.extra_bed_fee_cents::int, r.cot_and_extra_bed_together, r.min_price_cents::int,
       r.amenity_keys, r.featured_amenity_keys, r.sort_order,
       r.is_active, r.archived_at, r.featured_rate_plan_id,
       (now() AT TIME ZONE p.timezone)::date::text AS today
     FROM rooms r
     JOIN properties p ON p.id = r.property_id
     WHERE ${CURRENT_PROPERTY_SQL} AND r.id = $3::uuid AND r.archived_at IS NULL`,
    [roomId],
  );
  if (!room) return null;

  const collections = await host.queryOne<CollectionsRow>(
    `SELECT
       (SELECT COALESCE(json_agg(json_build_object(
          'id', i.id, 'url', i.url, 'sortOrder', i.sort_order, 'altText', i.alt_text
        ) ORDER BY i.sort_order, i.created_at), '[]'::json)
        FROM room_images i WHERE i.room_id = r.id) AS photos,
       (SELECT COALESCE(json_agg(t ORDER BY t.sort_order, t.name), '[]'::json)
        FROM (SELECT ${RATE_COLUMNS} FROM rate_plans rp
              WHERE rp.room_id = r.id AND rp.archived_at IS NULL) t) AS rates,
       (SELECT COALESCE(array_agg(a.label), ARRAY[]::text[])
        FROM room_amenities ra JOIN amenities a ON a.id = ra.amenity_id
        WHERE ra.room_id = r.id) AS legacy_amenities
     FROM rooms r
     JOIN properties p ON p.id = r.property_id
     WHERE ${CURRENT_PROPERTY_SQL} AND r.id = $3::uuid`,
    [room.id],
  );

  const configured = normaliseBeds(room.bed_config);
  const beds = Object.keys(configured).length > 0 ? configured : bedsFromLegacyLabel(room.bed_type);

  // A room never saved from this editor reads its amenities from the legacy
  // join table, so the host starts from what guests see today.
  const amenities =
    room.amenity_keys === null
      ? amenitiesFromLegacy(collections?.legacy_amenities ?? [])
      : { amenityKeys: room.amenity_keys, featuredAmenityKeys: room.featured_amenity_keys };

  return {
    property: {
      id: room.property_id,
      name: room.property_name,
      cancellationTier: room.cancellation_tier,
      policyVersion: await policyInForce(getPool()),
      today: room.today,
    },
    room: {
      id: room.id,
      propertyId: room.property_id,
      name: room.name,
      description: room.description,
      sizeM2: num(room.size_sqm),
      beds,
      maxAdults: room.max_adults,
      maxChildren: room.max_children,
      units: room.total_units,
      baseOccupancy: room.base_occupancy,
      extraAdultFeeCents: room.extra_adult_fee_cents,
      extraChildFeeCents: room.extra_child_fee_cents,
      cotsMax: room.cots_max,
      cotFeeCents: room.cot_fee_cents,
      extraBedsMax: room.extra_beds_max,
      extraBedFeeCents: room.extra_bed_fee_cents,
      cotAndExtraBedTogether: room.cot_and_extra_bed_together,
      minPriceCents: room.min_price_cents,
      amenityKeys: amenities.amenityKeys,
      featuredAmenityKeys: amenities.featuredAmenityKeys,
      sortOrder: room.sort_order,
      status: statusOf(room),
      featuredRateId: room.featured_rate_plan_id,
    },
    photos: collections?.photos ?? [],
    rates: (collections?.rates ?? []).map(toRateRecord),
  };
}
