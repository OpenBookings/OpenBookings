import type { OpenRun, PropertyCancellationTier } from "@openbookings/pricing";
import type { BedConfig, RateExtraKey } from "./constants";

/** The five sections the room editor's rail lists, in the order a host fills them in. */
export const ROOM_SECTION_IDS = ["identity", "space", "photos", "amenities", "rates"] as const;

export type RoomSectionId = (typeof ROOM_SECTION_IDS)[number];

export const ROOM_SECTION_LABELS: Record<RoomSectionId, string> = {
  identity: "Identity",
  space: "Space",
  photos: "Photos",
  amenities: "Amenities",
  rates: "Rates",
};

/**
 * Derived, not stored: `archived_at` set → archived; otherwise `is_active` →
 * published; otherwise draft. Keeping `is_active` as "published" is what lets
 * the guest page and search keep filtering on the column they already use.
 */
export type RoomStatus = "draft" | "published" | "archived";

interface RoomRecord {
  id: string;
  propertyId: string;
  name: string;
  description: string | null;
  /** numeric(6,1), already converted from the string node-postgres returns. */
  sizeM2: number | null;
  beds: BedConfig;
  maxAdults: number;
  maxChildren: number;
  /** `rooms.total_units` — the baseline R&A's availability is computed from. */
  units: number;
  /** Guests the rate includes; guests above it pay the extra fees (0040). */
  baseOccupancy: number;
  /** Cents per extra guest per night. NULL = not charged. */
  extraAdultFeeCents: number | null;
  extraChildFeeCents: number | null;
  /** 0 = not offered. */
  cotsMax: number;
  /** Cents per night; 0 = free, NULL when not offered. */
  cotFeeCents: number | null;
  extraBedsMax: number;
  extraBedFeeCents: number | null;
  /** false = a guest gets cots or extra beds, not both. */
  cotAndExtraBedTogether: boolean;
  /** The least a night here may cost, in cents (0080), or null for none. */
  minPriceCents: number | null;
  amenityKeys: string[];
  featuredAmenityKeys: string[];
  sortOrder: number;
  status: RoomStatus;
  /** The rate featured on the hotel page (0074), or null. One of this room's rates. */
  featuredRateId: string | null;
}

export interface RoomPhotoRecord {
  id: string;
  url: string;
  sortOrder: number;
  altText: string | null;
}

export interface RatePlanRecord {
  id: string;
  roomId: string;
  name: string;
  description: string | null;
  breakfast: boolean;
  lunch: boolean;
  dinner: boolean;
  extras: RateExtraKey[];
  otherInclusion: string | null;
  /** Days before arrival. 0 = same day. */
  minAdvanceDays: number;
  /** Days ahead. null = no limit. */
  maxAdvanceDays: number | null;
  /** true = follows the property's cancellation tier; false = Non-refundable. */
  refundable: boolean;
  active: boolean;
  /**
   * Whether R&A has set a base rate (`bar > 0`). The editor shows no price, but
   * it has to know whether one exists: an unpriced rate must not go on sale,
   * because guest search reads `bar` as the nightly price.
   */
  priced: boolean;
  /**
   * The base rate R&A set, in cents (0 = none). Shown read-only, for the
   * Non-refundable comparison (Annex B B.4); R&A is where it changes.
   */
  barCents: number;
  sortOrder: number;
  /**
   * The runs of nights over the coming year from the property's today that no
   * closure of the rate or the room covers: what the Sheet's "Guests see it
   * from … to …" is worked out from, with the rate's booking window.
   */
  openRuns: OpenRun[];
}

/** Everything the room editor screen needs, loaded in one pass. */
export interface RoomEditorData {
  room: RoomRecord;
  photos: RoomPhotoRecord[];
  rates: RatePlanRecord[];
  property: {
    id: string;
    name: string;
    cancellationTier: PropertyCancellationTier;
    /** The rules a booking made now gets. */
    policyVersion: string;
    /** Today where the property is, YYYY-MM-DD. */
    today: string;
  };
}

/** One row of the Rooms index. */
export interface RoomListItem {
  id: string;
  name: string;
  sizeM2: number | null;
  beds: BedConfig;
  legacyBedLabel: string | null;
  units: number;
  activeRates: number;
  coverUrl: string | null;
  status: Exclude<RoomStatus, "archived">;
  sortOrder: number;
}
