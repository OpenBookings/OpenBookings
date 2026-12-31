import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  check,
  boolean,
  char,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import type { VatTreatment } from "./billing-types";

/** PostGIS `geography(point, 4326)` — opaque here; geo predicates (ST_DWithin, ST_X/Y) go through raw sql. */
const geographyPoint = customType<{ data: string }>({
  dataType() {
    return "geography(point, 4326)";
  },
});

export const accountTypeEnum = pgEnum("account_type", ["private", "business"]);
export const adjustmentTypeEnum = pgEnum("adjustment_type", ["flat", "percent"]);
export const bookingStatusEnum = pgEnum("booking_status", [
  "pending",
  "confirmed",
  "cancelled",
  "completed",
  "no_show",
  /** Guest arrived (0027). Tells an early departure apart from a no-show. */
  "checked_in",
]);
/** A property's base cancellation tier (0027, Annex B). Non-refundable is a rate type, not a tier here. */
export const cancellationTierEnum = pgEnum("cancellation_tier", ["flex", "standard"]);
/** The tier a reserved room was booked under (0027). Unlike a property, a room can be Non-refundable. */
export const reservationCancellationTierEnum = pgEnum("reservation_cancellation_tier", [
  "flex",
  "standard",
  "non_refundable",
]);
export const refundReasonEnum = pgEnum("refund_reason", [
  "guest_cancellation",
  "early_departure",
  "host_cancellation",
  "property_unable",
  "travel_restriction",
  "goodwill",
  /** The tourist tax a no-show gets back (0078). */
  "no_show",
]);
export const paymentStatusEnum = pgEnum("payment_status", [
  "pending",
  "requires_action",
  "succeeded",
  "failed",
  "refunded",
  "partially_refunded",
]);
export const rateModifierTypeEnum = pgEnum("rate_modifier_type", [
  "extra_guest",
  "length_of_stay",
  "early_bird",
  "last_minute",
  "day_of_week",
  "platform_offer",
]);
export const transactionTypeEnum = pgEnum("transaction_type", [
  "charge",
  "refund",
  "partial_refund",
  "payout",
  "platform_fee",
]);

export const amenities = pgTable("amenities", {
  id: uuid("id").defaultRandom().primaryKey(),
  label: varchar("label", { length: 100 }).notNull().unique(),
  icon: varchar("icon", { length: 50 }).notNull(),
  category: varchar("category", { length: 100 }).notNull(),
  sortOrder: smallint("sort_order").default(0),
});

export const properties = pgTable(
  "properties",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 255 }).notNull(),
    slug: varchar("slug", { length: 255 }).notNull().unique(),
    /** Public code a channel manager maps to (0079). Set by trigger on INSERT, never changed. */
    channelCode: text("channel_code").notNull().unique().default(sql`NULL`),
    addressLine1: varchar("address_line_1", { length: 255 }).notNull(),
    addressLine2: varchar("address_line_2", { length: 255 }),
    city: varchar("city", { length: 100 }).notNull(),
    postalCode: varchar("postal_code", { length: 20 }),
    country: char("country", { length: 2 }).notNull(),
    /** Sets the VAT rates for the split (0045). */
    accommodationType: text("accommodation_type").notNull().default("hotel"),
    /** Cents per person per night, VAT-inclusive, for the breakfast part of the split (0045, cents since 0058). */
    breakfastValueCents: bigint("breakfast_value_cents", { mode: "number" }),
    timezone: varchar("timezone", { length: 50 }).notNull(),
    location: geographyPoint("location").notNull(),
    /**
     * The host placed the pin by hand (0022). While true, editing the address
     * no longer moves the pin; the editor offers to make it follow again.
     */
    pinSetManually: boolean("pin_set_manually").notNull().default(false),
    checkInTime: time("check_in_time").notNull(),
    checkOutTime: time("check_out_time").notNull(),
    /** End of the arrival window. NULL = no stated cut-off. */
    checkInUntil: time("check_in_until"),
    /** Base cancellation tier for every refundable rate (0027). Changes apply to new bookings only. */
    cancellationTier: cancellationTierEnum("cancellation_tier").notNull().default("standard"),
    /**
     * When the host chose the cancellation tier (0071). NULL = still the
     * default, not yet chosen. Properties created before 0071's cut-off were
     * backfilled with their created_at.
     */
    cancellationTierSetAt: timestamp("cancellation_tier_set_at", { withTimezone: true }),
    /** The room count the host gave at onboarding (0071). */
    declaredRoomCount: integer("declared_room_count"),
    stripeAccountId: varchar("stripe_account_id", { length: 255 }).unique(),
    /**
     * OpenBookings' commission, taken as a Stripe application fee on the full
     * guest price. The one authoritative rate: checkout reads it per property.
     */
    commissionRate: numeric("commission_rate", { precision: 5, scale: 4 }).notNull().default("0.045"),
    // tax_rate: no longer read or written; dropped by a later migration (expand/contract).
    isActive: boolean("is_active").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    subtitle: varchar("subtitle", { length: 255 }),
    /** Better Auth user id of the owning host. NULL = unowned; authz fails closed. */
    ownerUserId: text("owner_user_id"),
    /** Generated demo hotel (0033). Invisible everywhere unless testing mode is on. */
    isDemo: boolean("is_demo").notNull().default(false),
  },
  (table) => [
    index("idx_hotels_is_active").on(table.isActive),
    index("idx_hotels_owner_user_id").on(table.ownerUserId),
    index("idx_properties_is_demo").on(table.isDemo).where(sql`${table.isDemo}`),
    check("properties_breakfast_value_cents_check", sql`${table.breakfastValueCents} >= 0`),
    check("properties_declared_room_count_check", sql`${table.declaredRoomCount} > 0`),
  ],
);

/**
 * Tourist tax rules (0026). Added on top of the room price; never
 * commissioned. A rule applies from `effectiveFrom` until the next one starts,
 * and is not edited once it has started. `charges` holds TouristTaxCharge[]
 * from @openbookings/pricing (a fixed charge's `amountCents`, a percent
 * charge's `percent`, since 0058); empty = no tourist tax from this date.
 */
export const touristTaxRules = pgTable(
  "tourist_tax_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    effectiveFrom: date("effective_from").notNull(),
    charges: jsonb("charges").notNull().default(sql`'[]'::jsonb`),
    childrenExempt: boolean("children_exempt").notNull().default(false),
    /** Per-person charges count infants too, unless children are exempt (0052). */
    infantsTaxed: boolean("infants_taxed").notNull().default(false),
    /**
     * The town also taxes nights paid for but not stayed (a no-show, the
     * nights after leaving early), as Berlin does: that tax is kept for a
     * night whose room price is kept (0078).
     */
    taxesUnstayedNights: boolean("taxes_unstayed_nights").notNull().default(false),
    maxNights: integer("max_nights"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Better Auth user id of whoever added it. */
    createdBy: text("created_by"),
  },
  (table) => [
    unique("tourist_tax_rules_property_date").on(table.propertyId, table.effectiveFrom),
    check("tourist_tax_rules_charges_array", sql`jsonb_typeof(${table.charges}) = 'array'`),
    check("tourist_tax_rules_max_nights", sql`${table.maxNights} IS NULL OR ${table.maxNights} > 0`),
  ],
);

export const rooms = pgTable(
  "rooms",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    /** Public code a channel manager maps to (0079). Set by trigger on INSERT, never changed. */
    channelCode: text("channel_code").notNull().unique().default(sql`NULL`),
    description: text("description"),
    baseOccupancy: integer("base_occupancy").notNull(),
    maxAdults: integer("max_adults").notNull(),
    maxChildren: integer("max_children").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    roomType: varchar("room_type", { length: 100 }),
    bedType: varchar("bed_type", { length: 100 }),
    sizeSqm: numeric("size_sqm", { precision: 6, scale: 1 }),
    /**
     * Physical units of this room type the property owns. Availability is a
     * property of the room type, not the rate plan: every rate plan attached
     * to this room draws from this one pool. `room_inventory` overrides it
     * per date; this is the standing default.
     */
    totalUnits: integer("total_units").notNull().default(1),
    /** Display order on the guest carousel and the Rooms index (0023). */
    sortOrder: smallint("sort_order").notNull().default(0),
    /** Soft delete (0023). Archived rooms are never active; their rows stay for past reservations. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    /**
     * Bed counts per bed type, e.g. `{ king: 1, sofa_bed: 1 }` (0023). `bedType`
     * keeps the label derived from it, because that is what the guest app reads.
     */
    bedConfig: jsonb("bed_config").$type<Record<string, number>>(),
    /**
     * Room-level amenity keys from the editor's fixed list (0023). NULL = never
     * saved from the editor; it then derives a selection from `room_amenities`.
     */
    amenityKeys: text("amenity_keys").array(),
    /** Up to six of `amenityKeys`, featured on the guest room card (0023). */
    featuredAmenityKeys: text("featured_amenity_keys").array().notNull().default(sql`'{}'::text[]`),
    /**
     * Per extra guest per night, cents (0040, cents since 0058). Guests above
     * `baseOccupancy` pay it, adults filling the included places first.
     * NULL = not charged. Never discounted.
     */
    extraAdultFeeCents: bigint("extra_adult_fee_cents", { mode: "number" }),
    extraChildFeeCents: bigint("extra_child_fee_cents", { mode: "number" }),
    /** How many cots fit (0040). 0 = not offered. */
    cotsMax: smallint("cots_max").notNull().default(0),
    /** Per cot per night, cents; 0 = free, NULL when not offered (0040). */
    cotFeeCents: bigint("cot_fee_cents", { mode: "number" }),
    extraBedsMax: smallint("extra_beds_max").notNull().default(0),
    extraBedFeeCents: bigint("extra_bed_fee_cents", { mode: "number" }),
    /** false = a guest gets cots or extra beds, not both (0040). */
    cotAndExtraBedTogether: boolean("cot_and_extra_bed_together").notNull().default(true),
    /**
     * The rate the host features on this room (0074): the hotel page shows it
     * first, under its own name and description. One per room, a rate of this
     * room; cleared when that rate is archived. Order only, never a price.
     */
    featuredRatePlanId: uuid("featured_rate_plan_id").references((): AnyPgColumn => ratePlans.id, {
      onDelete: "set null",
    }),
    /**
     * The least a night here may cost, cents, before extra guests and tourist
     * tax (0080). NULL = none set. Not used while a connected app sets prices.
     */
    minPriceCents: bigint("min_price_cents", { mode: "number" }),
  },
  (table) => [
    index("idx_rooms_hotel_id").on(table.propertyId),
    index("idx_rooms_property_order").on(table.propertyId, table.sortOrder),
    check("rooms_featured_amenities_max", sql`cardinality(${table.featuredAmenityKeys}) <= 6`),
    check("rooms_archived_not_active", sql`${table.archivedAt} IS NULL OR NOT ${table.isActive}`),
    check(
      "rooms_base_occupancy_within_max",
      sql`${table.baseOccupancy} <= ${table.maxAdults} + ${table.maxChildren}`,
    ),
    check("rooms_extra_adult_fee_cents_check", sql`${table.extraAdultFeeCents} >= 0`),
    check("rooms_extra_child_fee_cents_check", sql`${table.extraChildFeeCents} >= 0`),
    check("rooms_cot_fee_cents_check", sql`${table.cotFeeCents} >= 0`),
    check("rooms_extra_bed_fee_cents_check", sql`${table.extraBedFeeCents} >= 0`),
    check("rooms_min_price_cents_check", sql`${table.minPriceCents} > 0`),
  ],
);

export const ratePlans = pgTable(
  "rate_plans",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    /** Public code a channel manager maps to (0079). Set by trigger on INSERT, never changed. */
    channelCode: text("channel_code").notNull().unique().default(sql`NULL`),
    /** Best available rate per night, cents, VAT-inclusive (cents since 0058). */
    barCents: bigint("bar_cents", { mode: "number" }).notNull(),
    currency: char("currency", { length: 3 }).notNull().default("EUR"),
    /** true = follows the property's cancellation tier; false = a Non-refundable rate (0027). */
    isRefundable: boolean("is_refundable").notNull(),
    // booking_fee_rate: no longer read or written; dropped by a later migration (expand/contract).
    minStay: integer("min_stay").notNull().default(1),
    maxStay: integer("max_stay"),
    /** "Book at least N days before arrival". NULL or 0 = same day. */
    minAdvanceBooking: integer("min_advance_booking"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /** Shown to guests under the rate name (0023). */
    description: varchar("description", { length: 200 }),
    /** Meals are independent facts, not one meal-plan enum (0023). */
    includesBreakfast: boolean("includes_breakfast").notNull().default(false),
    includesLunch: boolean("includes_lunch").notNull().default(false),
    includesDinner: boolean("includes_dinner").notNull().default(false),
    /** Extra inclusions from the editor's fixed list, stored as keys (0023). */
    extras: text("extras").array().notNull().default(sql`'{}'::text[]`),
    otherInclusion: varchar("other_inclusion", { length: 120 }),
    /** "Book at most N days ahead". NULL = no limit (0023). */
    maxAdvanceBooking: integer("max_advance_booking"),
    /** Display order within the room (0023). */
    sortOrder: smallint("sort_order").notNull().default(0),
    /** Soft delete (0023). reservations reference rate plans, so a booked one is never removed. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => [
    check("rate_plans_currency_eur", sql`${table.currency} = 'EUR'`),
    index("idx_rate_plans_room_id").on(table.roomId, table.isActive),
    check("rate_plans_archived_not_active", sql`${table.archivedAt} IS NULL OR NOT ${table.isActive}`),
    check("rate_plans_base_price_positive", sql`${table.barCents} >= 0`),
  ],
);

export const rateOverrides = pgTable(
  "rate_overrides",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ratePlanId: uuid("rate_plan_id")
      .notNull()
      .references(() => ratePlans.id, { onDelete: "cascade" }),
    label: varchar("label", { length: 100 }),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    /** Cents (since 0058). */
    pricePerNightCents: bigint("price_per_night_cents", { mode: "number" }).notNull(),
    priority: integer("priority").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    isActive: boolean("is_active").notNull().default(true),
    /**
     * Better Auth user id of the host who set this price. NULL on rows written
     * before the column existed, and on any the system writes itself.
     *
     * The ARI grid's price build-up names the source of every step, and an
     * override is the one step a person chose deliberately — without this it
     * can only be reported as "an override exists", which is the question the
     * host was asking, not the answer.
     */
    createdBy: text("created_by"),
  },
  (table) => [
    index("idx_rate_overrides_plan_dates").on(table.ratePlanId, table.startDate, table.endDate),
    check("rate_overrides_price_positive", sql`${table.pricePerNightCents} >= 0`),
  ],
);

/**
 * What a price was before and after a host changed it (0080), so a wrong one
 * can be put back. Rows of one save share `changeSetId`; date prices get one
 * row per run of nights with the same old and new price. Written only by the
 * business app's price-changes.ts; deleted by the host-retention job.
 */
export const priceChanges = pgTable(
  "price_changes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    changeSetId: uuid("change_set_id").notNull(),
    propertyId: uuid("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
    roomId: uuid("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
    /** NULL for a lowest price, which is the room's. */
    ratePlanId: uuid("rate_plan_id").references(() => ratePlans.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"base" | "dates" | "lowest_price">().notNull(),
    /** Set for date prices only, inclusive. */
    startDate: date("start_date"),
    endDate: date("end_date"),
    /** NULL = there was none of its own. */
    beforeCents: bigint("before_cents", { mode: "number" }),
    afterCents: bigint("after_cents", { mode: "number" }),
    beforeLabel: text("before_label"),
    afterLabel: text("after_label"),
    changedBy: text("changed_by").notNull(),
    undoesChangeSetId: uuid("undoes_change_set_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("price_changes_property_idx").on(table.propertyId, table.createdAt.desc()),
    index("price_changes_set_idx").on(table.changeSetId),
    index("price_changes_undoes_idx").on(table.undoesChangeSetId).where(sql`${table.undoesChangeSetId} IS NOT NULL`),
    index("price_changes_created_idx").on(table.createdAt),
    check("price_changes_kind_check", sql`${table.kind} IN ('base', 'dates', 'lowest_price')`),
    check(
      "price_changes_shape_check",
      sql`(${table.kind} = 'lowest_price') = (${table.ratePlanId} IS NULL)
        AND (${table.kind} = 'dates') = (${table.startDate} IS NOT NULL)
        AND (${table.startDate} IS NULL) = (${table.endDate} IS NULL)
        AND (${table.startDate} IS NULL OR ${table.endDate} >= ${table.startDate})`,
    ),
  ],
);

export const rateModifiers = pgTable(
  "rate_modifiers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ratePlanId: uuid("rate_plan_id")
      .notNull()
      .references(() => ratePlans.id, { onDelete: "cascade" }),
    type: rateModifierTypeEnum("type").notNull(),
    triggerCondition: jsonb("trigger_condition").notNull(),
    adjustmentType: adjustmentTypeEnum("adjustment_type").notNull(),
    /** A percentage for `percent` rules; cents per night for `flat` rules (since 0058). */
    adjustmentValue: bigint("adjustment_value", { mode: "number" }).notNull(),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: smallint("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // One rule across several rate plans: one row per plan, sharing this id (0050).
    ruleGroupId: uuid("rule_group_id").notNull().defaultRandom(),
    // Set for "All rate plans": a trigger copies the rule onto new plans (0050).
    appliesToAll: boolean("applies_to_all").notNull().default(false),
  },
  (table) => [
    index("idx_rate_modifiers_plan_active").on(table.ratePlanId, table.isActive),
    uniqueIndex("uq_rate_modifiers_group_plan").on(table.ruleGroupId, table.ratePlanId),
    // A lower last-minute price is a stay discount, so a percentage (0050).
    check(
      "rate_modifiers_last_minute_discount_percent",
      sql`${table.type} <> 'last_minute' OR ${table.adjustmentValue} > 0 OR ${table.adjustmentType} = 'percent'`,
    ),
    // Discounts lower the price, so they are stored negative (0041).
    check(
      "rate_modifiers_discount_sign",
      sql`${table.type} NOT IN ('length_of_stay', 'early_bird') OR ${table.adjustmentValue} < 0`,
    ),
    // Discounts are a percentage; fixed amounts are per-night surcharges only (0042).
    check(
      "rate_modifiers_discount_percent",
      sql`${table.type} NOT IN ('length_of_stay', 'early_bird') OR ${table.adjustmentType} = 'percent'`,
    ),
  ],
);

export const propertyAmenities = pgTable(
  "property_amenities",
  {
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    amenityId: uuid("amenity_id")
      .notNull()
      .references(() => amenities.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.propertyId, table.amenityId] })],
);

/**
 * Guest-facing listing content, 1:1 with `properties`.
 *
 * One table rather than three (prose / policy / legal) because it is one
 * screen's worth of content edited together, and it costs the public listing
 * page a single LEFT JOIN. Every column is nullable: the row must be able to
 * exist before the host has filled it in. Completeness is an application-layer
 * rule (see the editor's completion.ts), not a database constraint.
 */
export const propertyContent = pgTable("property_content", {
  propertyId: uuid("property_id")
    .primaryKey()
    .references(() => properties.id, { onDelete: "cascade" }),

  // Prose
  overviewHeadline: varchar("overview_headline", { length: 120 }),
  overviewDescription: text("overview_description"),
  locationAbout: text("location_about"),
  ctaHeadline: varchar("cta_headline", { length: 120 }),
  ctaBody: text("cta_body"),
  finePrint: text("fine_print").array(),

  // Policy facts. The arrival window itself lives on `properties`.
  reception24h: boolean("reception_24h").notNull().default(false),
  /** Always true: every payment goes through the platform (0021). Kept for the listing page. */
  prepaymentRequired: boolean("prepayment_required").notNull().default(true),
  childrenWelcome: boolean("children_welcome").notNull().default(true),
  minCheckInAge: integer("min_check_in_age"),
  // Cots and extra beds are per room (rooms.cots_max …, 0040); the property-wide columns went in 0043.
  petsAllowed: boolean("pets_allowed").notNull().default(false),
  paymentMethods: text("payment_methods").array(),

  // Legal / business details, shown in the guest-facing business details modal.
  legalCompanyName: varchar("legal_company_name", { length: 255 }),
  contactEmail: varchar("contact_email", { length: 255 }),
  contactPhone: varchar("contact_phone", { length: 50 }),
  companyRegistration: varchar("company_registration", { length: 100 }),
  vatNumber: varchar("vat_number", { length: 100 }),

  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The catalogue behind `property_content.payment_methods`.
 *
 * A lookup table rather than a hardcoded map in the listing page: adding a
 * method, swapping a logo, or fixing a name is a row edit, not a deploy. The
 * `code` is what the host's selection stores, so it is the primary key.
 *
 * `artworkUrl` is nullable because not every method has a logo — such a method
 * renders as its label. `note` is the tooltip shown beside the label. Cash was
 * the original case for both; it is retired (is_active = false, 0021) because
 * every payment now goes through the platform.
 */
export const paymentMethods = pgTable("payment_methods", {
  code: varchar("code", { length: 32 }).primaryKey(),
  label: varchar("label", { length: 60 }).notNull(),
  artworkUrl: text("artwork_url"),
  note: varchar("note", { length: 160 }),
  sortOrder: smallint("sort_order").notNull().default(0),
  isActive: boolean("is_active").notNull().default(true),
});

/**
 * "Nearby" rows on the listing page's Location section.
 *
 * `distance` is a display string ("50 m", "1.2 km"), not a number: the host is
 * describing walking distance loosely, and a numeric column invites a precision
 * they do not have. `icon` is a lucide name from the curated set the editor
 * offers, resolved by the same getIcon helper AmenitiesSection.tsx uses.
 */
export const propertyHighlights = pgTable(
  "property_highlights",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    label: varchar("label", { length: 100 }).notNull(),
    icon: varchar("icon", { length: 50 }).notNull(),
    distance: varchar("distance", { length: 30 }).notNull(),
    sortOrder: smallint("sort_order").notNull().default(0),
  },
  (table) => [
    index("idx_property_highlights_property").on(table.propertyId, table.sortOrder),
  ],
);

export const roomAmenities = pgTable(
  "room_amenities",
  {
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    amenityId: uuid("amenity_id")
      .notNull()
      .references(() => amenities.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.roomId, table.amenityId] })],
);

export const propertyImages = pgTable("property_images", {
  id: uuid("id").defaultRandom().primaryKey(),
  propertyId: uuid("property_id")
    .notNull()
    .references(() => properties.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  group: varchar("group", { length: 50 }),
  sortOrder: smallint("sort_order").notNull().default(0),
  altText: text("alt_text"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const roomImages = pgTable(
  "room_images",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    group: varchar("group", { length: 50 }),
    sortOrder: smallint("sort_order").notNull().default(0),
    altText: text("alt_text"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_room_images_room_id").on(table.roomId, table.sortOrder)],
);

/**
 * Sparse per-date availability layer for a room type. A missing row is the
 * common case and means "nothing special about this date".
 *
 * Effective availability resolves in two layers, same precedence pattern as
 * rates (explicit beats computed):
 *   1. computed  = COALESCE(total_rooms, rooms.total_units) - blocked_rooms - booked
 *   2. override  = available_override, when set, wins outright
 * Both layers stay queryable so the grid's detail panel can explain *why* a
 * number is what it is.
 */
export const roomInventory = pgTable(
  "room_inventory",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    /** Per-date capacity override. NULL = use rooms.total_units. */
    totalRooms: integer("total_rooms"),
    /** Units withheld from sale — maintenance, owner use. Reduces the computed baseline. */
    blockedRooms: integer("blocked_rooms").notNull().default(0),
    /** Explicit host-set availability. When set, beats the computed baseline entirely. */
    availableOverride: integer("available_override"),
    note: text("note"),
    /** Better Auth user id of the host who last touched this date. */
    updatedBy: text("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("room_inventory_unique_date").on(table.roomId, table.date),
    index("idx_room_inventory_room_date").on(table.roomId, table.date),
  ],
);

/**
 * Host-set date-range rules on a single rate plan: closures, minimum/maximum
 * stay, and closed-to-arrival / closed-to-departure.
 *
 * Closure and restriction share one table because they are the same kind of
 * thing (a host-set rule over a date range on a rate plan) and the grid needs
 * both in one pass. They stay distinct downstream: `is_closed` renders as the
 * Closed state, the other columns render as Restricted. A date carrying both
 * is Closed — unbookable outranks constrained.
 *
 * Overlaps resolve by `priority DESC`, mirroring `rate_overrides`.
 */
export const ratePlanRestrictions = pgTable(
  "rate_plan_restrictions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ratePlanId: uuid("rate_plan_id")
      .notNull()
      .references(() => ratePlans.id, { onDelete: "cascade" }),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    /** Host closed this rate plan outright for these dates. */
    isClosed: boolean("is_closed").notNull().default(false),
    /** Per-date override of rate_plans.min_stay / max_stay. NULL = inherit the plan default. */
    minStay: integer("min_stay"),
    maxStay: integer("max_stay"),
    closedToArrival: boolean("closed_to_arrival").notNull().default(false),
    closedToDeparture: boolean("closed_to_departure").notNull().default(false),
    priority: integer("priority").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    note: text("note"),
    /** Better Auth user id of the host who set this — the detail panel shows who and when. */
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_rate_plan_restrictions_plan_dates").on(
      table.ratePlanId,
      table.startDate,
      table.endDate,
    ),
  ],
);

/**
 * Host-set date-range closure of a whole room type.
 *
 * Distinct from the three neighbouring concepts, and the distinction is the
 * point of the table:
 *
 * - `room_inventory.blocked_rooms` withholds *some* units — a broken room.
 *   The room type is still sellable on every rate plan that has stock left.
 * - `room_inventory.available_override = 0` says "no units left", which the
 *   grid reads as sold out. A host seeing that looks for the booking that
 *   filled the room; there isn't one.
 * - `rate_plan_restrictions.is_closed` closes one rate plan. Closing a room
 *   type by closing each of its plans loses the fact that they were one
 *   decision, and silently leaves the next plan added to the room open.
 *
 * A closure here cascades to every rate plan on the room for those dates, and
 * the grid says so rather than repeating the reason on each row.
 *
 * Shaped like `rate_plan_restrictions` on purpose — same range semantics, same
 * `priority DESC` overlap resolution, same soft delete — so the query layer
 * reads both through the same kind of LATERAL and reopening preserves who
 * closed what.
 */
export const roomClosures = pgTable(
  "room_closures",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    priority: integer("priority").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    note: text("note"),
    /** Better Auth user id of the host who closed it — the detail panel names them. */
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_room_closures_room_dates").on(
      table.roomId,
      table.startDate,
      table.endDate,
    ),
  ],
);

export const bookings = pgTable(
  "bookings",
  {
    // app.new_booking_id() (0056): a UUID whose first 8 characters no other
    // booking has, so `OB-XXXX-XXXX` (booking-reference.ts) is unique.
    id: uuid("id").default(sql`app.new_booking_id()`).primaryKey(),
    hotelId: uuid("hotel_id")
      .notNull()
      .references(() => properties.id),
    // Better Auth user ids are text, not uuid
    userId: text("user_id").notNull(),
    checkInDate: date("check_in_date").notNull(),
    checkOutDate: date("check_out_date").notNull(),
    status: bookingStatusEnum("status").notNull().default("pending"),
    // The exact money split, in cents (0035). The whole-euro total_amount and booking_fee_amount went in 0058.
    /** The stay, VAT included. Commission is taken on this. */
    roomsTotalCents: bigint("rooms_total_cents", { mode: "number" }).notNull().default(0),
    /** Passed through to the host for their town; never commissioned. */
    touristTaxCents: bigint("tourist_tax_cents", { mode: "number" }).notNull().default(0),
    /** What the guest paid: rooms plus tourist tax. */
    totalCents: bigint("total_cents", { mode: "number" }).notNull().default(0),
    /** OpenBookings' application fee. 0 while the fee is switched off. */
    commissionCents: bigint("commission_cents", { mode: "number" }).notNull().default(0),
    // The commission split the guest was charged (0036). NULL on bookings from before it.
    commissionRate: numeric("commission_rate", { precision: 6, scale: 5 }),
    /** 'NL_DOMESTIC' | 'EU_REVERSE_CHARGE', enforced by a DB check constraint. */
    commissionVatTreatment: text("commission_vat_treatment").$type<VatTreatment>(),
    commissionNetCents: bigint("commission_net_cents", { mode: "bigint" }),
    commissionVatCents: bigint("commission_vat_cents", { mode: "bigint" }),
    /** The guest Terms and Host Agreement in force when the rooms were held (0087). NULL on bookings from before it. */
    termsVersion: text("terms_version"),
    hostAgreementVersion: text("host_agreement_version"),
    currency: char("currency", { length: 3 }).notNull().default("EUR"),
    stripePaymentIntentId: varchar("stripe_payment_intent_id", { length: 255 }),
    guestNotes: text("guest_notes"),
    cancellationReason: text("cancellation_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    noShowReportedAt: timestamp("no_show_reported_at", { withTimezone: true }),
    /** Booking Time (0027): when the booking was confirmed (paid), not when the intent was created. */
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    /** Last night actually stayed when the guest left early (0027). */
    departedEarlyOn: date("departed_early_on"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("bookings_currency_eur", sql`${table.currency} = 'EUR'`),
    index("idx_bookings_dates").on(table.checkInDate, table.checkOutDate),
    index("idx_bookings_hotel_id").on(table.hotelId),
    index("idx_bookings_status").on(table.status),
    index("idx_bookings_stripe_pi").on(table.stripePaymentIntentId),
    index("idx_bookings_user_id").on(table.userId),
    index("idx_bookings_check_out").on(table.checkOutDate),
    uniqueIndex("bookings_reference_key").on(sql`left(${table.id}::text, 8)`),
  ],
);

export const reservations = pgTable(
  "reservations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id),
    ratePlanId: uuid("rate_plan_id")
      .notNull()
      .references(() => ratePlans.id),
    adults: integer("adults").notNull().default(1),
    children: integer("children").notNull().default(0),
    /** Under 2: no place, no fee (0042). */
    infants: smallint("infants").notNull().default(0),
    /** Cots and extra beds booked with the room (0040), paid at the property (0042). */
    cots: smallint("cots").notNull().default(0),
    extraBeds: smallint("extra_beds").notNull().default(0),
    /** What the guest owes the hotel for the cots and extra beds, fixed at booking, cents. Not in `totalCents` (0042). */
    payAtPropertyCents: bigint("pay_at_property_cents", { mode: "number" }).notNull().default(0),
    /** VAT inside each night (`grossCents`/`vatCents`), copied from the intent. Null for bookings from before 0045. */
    vatSplit: jsonb("vat_split"),
    totalNights: integer("total_nights").notNull(),
    /** The stay's average night, cents. */
    pricePerNightCents: bigint("price_per_night_cents", { mode: "number" }).notNull(),
    /** The stay, cents, VAT-inclusive, excl. tourist tax. */
    totalCents: bigint("total_cents", { mode: "number" }).notNull(),
    /** Tourist tax owed, fixed at booking time, cents (0026). Not part of `totalCents`. */
    touristTaxCents: bigint("tourist_tax_cents", { mode: "number" }).notNull().default(0),
    /** The TouristTaxLine[] breakdown shown at booking time, `amountCents` per line (0026). */
    touristTaxLines: jsonb("tourist_tax_lines").notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Policy snapshot (0027), written at confirmation. NULL while pending.
    // Refund logic reads only these, never the current property tier.
    cancellationTier: reservationCancellationTierEnum("cancellation_tier"),
    checkInAt: timestamp("check_in_at", { withTimezone: true }),
    /** The cancellation deadline: free cancellation up to here. NULL = Non-refundable. */
    fullRefundUntil: timestamp("full_refund_until", { withTimezone: true }),
    /** NightValue[] — `{ date, priceCents, touristTaxCents }` per night (0027, cents since 0058). */
    nights: jsonb("nights").notNull().default(sql`'[]'::jsonb`),
    /** Which wording of Annex B the guest agreed to (0027). */
    policyVersion: text("policy_version"),
    /** Rooms cancel individually (0027); the booking is cancelled once every room is. */
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (table) => [
    index("idx_reservations_booking_id").on(table.bookingId),
    index("idx_reservations_room_id").on(table.roomId),
    check("reservations_nights_array", sql`jsonb_typeof(${table.nights}) = 'array'`),
    check("reservations_price_positive", sql`${table.pricePerNightCents} >= 0`),
    check("reservations_total_positive", sql`${table.totalCents} >= 0`),
    check("reservations_pay_at_property_cents_check", sql`${table.payAtPropertyCents} >= 0`),
  ],
);

/** Who moved a refund's money (0053). */
export type RefundSource = "openbookings" | "stripe_dashboard" | "dispute";

/** One row per refund OpenBookings executes or records (0027). `transactions` stays the payment ledger. */
export const refunds = pgTable(
  "refunds",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id),
    /** NULL for refunds that cover the whole booking (goodwill). */
    reservationId: uuid("reservation_id").references(() => reservations.id),
    /** NULL exactly when `source` is not 'openbookings' (0053): OpenBookings did not decide why that money went. */
    reason: refundReasonEnum("reason"),
    /**
     * Who moved the money (0053): 'openbookings', or outside it — 'stripe_dashboard'
     * (the host refunded in their own Stripe) or 'dispute' (lost). An outside row
     * is `succeeded`, keyed '<source>:<Stripe id>', and until explained holds its
     * whole amount as `accommodationCents` (`splitExplainedAt` NULL).
     */
    source: text("source").$type<RefundSource>().notNull().default("openbookings"),
    // Cents (since 0058). `amountCents` = accommodation + tourist tax.
    accommodationCents: bigint("accommodation_cents", { mode: "number" }).notNull(),
    touristTaxCents: bigint("tourist_tax_cents", { mode: "number" }).notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    /** The calculator's RefundResult (amounts in `…Cents`), so host and guest can see why. */
    breakdown: jsonb("breakdown").notNull().default(sql`'{}'::jsonb`),
    status: paymentStatusEnum("status").notNull().default("pending"),
    stripeRefundId: varchar("stripe_refund_id", { length: 255 }),
    idempotencyKey: varchar("idempotency_key", { length: 255 }).notNull().unique("refunds_idempotency_key_unique"),
    /** Better Auth user id; NULL = the system. */
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** When the row was last sent to Stripe (0047); a retry skips a `pending` row tried in the last five minutes. */
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    /** When staff entered the host's room price / tourist tax split of an outside row (0053). */
    splitExplainedAt: timestamp("split_explained_at", { withTimezone: true }),
    splitExplainedBy: text("split_explained_by"),
  },
  (table) => [
    index("idx_refunds_booking_id").on(table.bookingId),
    check(
      "refunds_amount_sum",
      sql`${table.amountCents} = ${table.accommodationCents} + ${table.touristTaxCents} AND ${table.amountCents} >= 0`,
    ),
    check("refunds_source_check", sql`${table.source} IN ('openbookings', 'stripe_dashboard', 'dispute')`),
    check("refunds_reason_by_source", sql`(${table.source} = 'openbookings') = (${table.reason} IS NOT NULL)`),
    check("refunds_split_explained", sql`${table.splitExplainedAt} IS NULL OR ${table.source} <> 'openbookings'`),
  ],
);

export const transactions = pgTable(
  "transactions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id),
    type: transactionTypeEnum("type").notNull(),
    provider: varchar("provider", { length: 50 }).notNull().default("stripe"),
    providerPaymentId: varchar("provider_payment_id", { length: 255 }).notNull(),
    /** Cents (since 0058; whole euros before). */
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    currency: char("currency", { length: 3 }).notNull().default("EUR"),
    status: paymentStatusEnum("status").notNull().default("pending"),
    failureCode: varchar("failure_code", { length: 100 }),
    failureMessage: text("failure_message"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("transactions_currency_eur", sql`${table.currency} = 'EUR'`),
    check("transactions_amount_positive", sql`${table.amountCents} > 0`),
    index("idx_transactions_booking_id").on(table.bookingId),
    index("idx_transactions_provider_payment").on(table.providerPaymentId),
    index("idx_transactions_status").on(table.status),
    index("idx_transactions_type").on(table.type),
  ],
);

/** A 15-minute hold on rooms while the guest pays (0033). Becomes a booking once paid. */
export const bookingIntents = pgTable(
  "booking_intents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id").notNull(),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id),
    checkInDate: date("check_in_date").notNull(),
    checkOutDate: date("check_out_date").notNull(),
    status: text("status").notNull().default("open"),
    holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }).notNull(),
    /** IntentSnapshot, amounts in `…Cents` (since 0058). */
    snapshot: jsonb("snapshot").notNull(),
    totalCents: bigint("total_cents", { mode: "number" }).notNull(),
    touristTaxCents: bigint("tourist_tax_cents", { mode: "number" }).notNull().default(0),
    commissionCents: bigint("commission_cents", { mode: "number" }).notNull().default(0),
    currency: char("currency", { length: 3 }).notNull().default("EUR"),
    paymentProvider: text("payment_provider").notNull().default("stripe"),
    paymentSessionId: text("payment_session_id").unique(),
    paymentAccountId: text("payment_account_id"),
    paymentReference: text("payment_reference"),
    refundReference: text("refund_reference"),
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("booking_intents_currency_eur", sql`${table.currency} = 'EUR'`),
    index("idx_booking_intents_status_hold").on(table.status, table.holdExpiresAt),
    index("idx_booking_intents_user_status").on(table.userId, table.status),
    index("idx_booking_intents_property").on(table.propertyId),
    check(
      "booking_intents_status",
      sql`${table.status} IN ('open','paid','expired','failed','abandoned','oversold','refunded_oversold')`,
    ),
    check("booking_intents_dates", sql`${table.checkOutDate} > ${table.checkInDate}`),
  ],
);

/**
 * Every Checkout Session the platform made for an intent (0046). Only a paid
 * session listed here, on its account and for its amount, confirms the intent.
 */
export const bookingIntentPaymentSessions = pgTable(
  "booking_intent_payment_sessions",
  {
    sessionId: text("session_id").primaryKey(),
    intentId: uuid("intent_id")
      .notNull()
      .references(() => bookingIntents.id, { onDelete: "cascade" }),
    accountId: text("account_id").notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_booking_intent_payment_sessions_intent").on(table.intentId),
    check("booking_intent_payment_sessions_amount_cents_check", sql`${table.amountCents} >= 0`),
  ],
);

export const bookingIntentRooms = pgTable(
  "booking_intent_rooms",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    intentId: uuid("intent_id")
      .notNull()
      .references(() => bookingIntents.id, { onDelete: "cascade" }),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id),
    ratePlanId: uuid("rate_plan_id")
      .notNull()
      .references(() => ratePlans.id),
    adults: integer("adults").notNull(),
    children: integer("children").notNull().default(0),
    /** Under 2: no place, no fee (0042). */
    infants: smallint("infants").notNull().default(0),
    /** Cots and extra beds booked with the room (0040), paid at the property (0042). */
    cots: smallint("cots").notNull().default(0),
    extraBeds: smallint("extra_beds").notNull().default(0),
    // Money in cents (since 0058), JSON amounts in `…Cents` keys.
    /** What the guest owes the hotel for the cots and extra beds. Not in `stayTotalCents` (0042). */
    payAtPropertyCents: bigint("pay_at_property_cents", { mode: "number" }).notNull().default(0),
    /** The stay discount already in `stayTotalCents`, for checkout: "Weekly discount", 4200 (0042). */
    discountLabel: text("discount_label"),
    discountCents: bigint("discount_cents", { mode: "number" }),
    /** `{ date, priceCents }` per night. */
    nights: jsonb("nights").notNull(),
    /** Base rate per night, before extra guests and discount, for checkout (0044). Empty on older intents. */
    rateNights: jsonb("rate_nights").notNull().default(sql`'[]'::jsonb`),
    /** Guests above base occupancy, already in `stayTotalCents` (0044). */
    extraGuests: jsonb("extra_guests").notNull().default(sql`'[]'::jsonb`),
    /** Cot and extra bed lines behind `payAtPropertyCents` (0044). */
    payAtPropertyLines: jsonb("pay_at_property_lines").notNull().default(sql`'[]'::jsonb`),
    /** VAT inside each night, room and breakfast, for the host's books. Null when unknown (0045). */
    vatSplit: jsonb("vat_split"),
    stayTotalCents: bigint("stay_total_cents", { mode: "number" }).notNull(),
    touristTaxCents: bigint("tourist_tax_cents", { mode: "number" }).notNull().default(0),
    touristTaxLines: jsonb("tourist_tax_lines").notNull().default(sql`'[]'::jsonb`),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    index("idx_booking_intent_rooms_room").on(table.roomId),
    index("idx_booking_intent_rooms_intent").on(table.intentId),
    check("booking_intent_rooms_nights_array", sql`jsonb_typeof(${table.nights}) = 'array'`),
    check("booking_intent_rooms_pay_at_property_cents_check", sql`${table.payAtPropertyCents} >= 0`),
    check("booking_intent_rooms_discount_cents_check", sql`${table.discountCents} > 0`),
  ],
);

const xid8 = customType<{ data: string }>({
  dataType() {
    return "xid8";
  },
});

/** Append-only log of what happened to a booking and who did it. */
export const bookingEvents = pgTable(
  "booking_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    reservationId: uuid("reservation_id").references(() => reservations.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    actorKind: text("actor_kind").notNull(),
    actorId: text("actor_id"),
    reason: text("reason"),
    data: jsonb("data").notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Transaction that wrote the event (0079); with `seq`, a total order for the event feed. */
    txid: xid8("txid").notNull().default(sql`pg_current_xact_id()`),
    seq: bigint("seq", { mode: "number" }).generatedAlwaysAsIdentity(),
  },
  (table) => [
    index("idx_booking_events_txid_seq").on(table.txid, table.seq),
    index("idx_booking_events_booking").on(table.bookingId, table.createdAt),
    check("booking_events_actor_kind", sql`${table.actorKind} IN ('guest','host','system','admin')`),
  ],
);

export const messageThreads = pgTable(
  "message_threads",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** NULL = pre-booking inquiry, not yet tied to a booking. */
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    // Better Auth user ids are text, not uuid
    hostId: text("host_id").notNull(),
    guestId: text("guest_id").notNull(),
    /** 'open' | 'closed' | 'flagged', enforced by a DB check constraint. */
    status: text("status").notNull().default("open"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_message_threads_host_id").on(table.hostId, table.updatedAt),
    index("idx_message_threads_guest_id").on(table.guestId, table.updatedAt),
    index("idx_message_threads_booking_id").on(table.bookingId),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    threadId: uuid("thread_id")
      .notNull()
      .references(() => messageThreads.id, { onDelete: "cascade" }),
    // Better Auth user ids are text, not uuid. Nullable: NULL'd out by the
    // retention sweep when a message is anonymized.
    senderId: text("sender_id"),
    /** 'host' | 'guest', enforced by a DB check constraint. */
    senderRole: text("sender_role").notNull(),
    body: text("body").notNull(),
    flaggedReason: text("flagged_reason"),
    readAt: timestamp("read_at", { withTimezone: true }),
    /** Set once the per-thread NOTIFY has fired for this message; also the retention-sweep cursor. */
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    /** Set when the message is a host's private reply to a review (0039). */
    reviewId: uuid("review_id").references((): AnyPgColumn => reviews.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_messages_thread_id_created_at").on(table.threadId, table.createdAt),
    index("idx_messages_review").on(table.reviewId).where(sql`${table.reviewId} IS NOT NULL`),
    index("idx_messages_unread_sweep").on(table.createdAt),
    index("idx_messages_flagged").on(table.threadId),
  ],
);

/**
 * Idempotency ledger for the support bot's Chatwoot webhook. One row per
 * Chatwoot event (e.g. `message_created:<message_id>`). The webhook inserts
 * before enqueueing (ON CONFLICT DO NOTHING → duplicate delivery is a no-op);
 * the task handler sets `replied_at` after posting to Chatwoot so queue
 * retries never produce a second guest-facing reply.
 */
export const processedEvents = pgTable("processed_events", {
  eventId: text("event_id").primaryKey(),
  processedAt: timestamp("processed_at", { withTimezone: true }).notNull().defaultNow(),
  /** Set once a guest-facing reply (or escalation note) was posted for this event. */
  repliedAt: timestamp("replied_at", { withTimezone: true }),
});

/**
 * Support-bot context cache: recent conversation turns per Chatwoot
 * conversation, so each webhook doesn't re-fetch full history from the
 * Chatwoot API. Staleness (TTL) is enforced at read time off `updated_at`.
 */
export const supportContextCache = pgTable("support_context_cache", {
  /** Chatwoot conversation id (their ids are integers). */
  conversationId: bigint("conversation_id", { mode: "number" }).primaryKey(),
  /** Array of `{ role: "user" | "assistant", content: string }` turns, oldest first. */
  turns: jsonb("turns").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Support bot usage and rate limits (0063): one row per message the bot takes
 * on. No message content. Mirrors drizzle/0063_support_bot_turns.sql, 0064, 0066, 0067 and 0082.
 */
export const supportBotTurns = pgTable(
  "support_bot_turns",
  {
    eventId: text("event_id").primaryKey(),
    conversationId: bigint("conversation_id", { mode: "number" }).notNull(),
    contactId: bigint("contact_id", { mode: "number" }),
    audience: text("audience").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    outcome: text("outcome"),
    modelCalls: integer("model_calls").notNull().default(0),
    promptTokens: integer("prompt_tokens").notNull().default(0),
    completionTokens: integer("completion_tokens").notNull().default(0),
    toolCalls: integer("tool_calls").notNull().default(0),
    latencyMs: integer("latency_ms"),
    cachedPromptTokens: integer("cached_prompt_tokens").notNull().default(0),
    model: text("model"),
    handoffReason: text("handoff_reason"),
    helpSearches: integer("help_searches").notNull().default(0),
    helpSearchMisses: integer("help_search_misses").notNull().default(0),
    /** `<provider>:<model id>` from AI_MODELS (0067). */
    modelRef: text("model_ref"),
    /** The tools a host turn used, in order (0082). Empty for guests. */
    toolsUsed: text("tools_used").array().notNull().default(sql`'{}'::text[]`),
    /** What a host asked, how many replies were written and which checks sent one back: codes only (0084). */
    questionKinds: text("question_kinds").array().notNull().default(sql`'{}'::text[]`),
    replyTries: integer("reply_tries").notNull().default(0),
    rejectedChecks: text("rejected_checks").array().notNull().default(sql`'{}'::text[]`),
  },
  (t) => [
    index("support_bot_turns_conversation_idx").on(t.conversationId, t.receivedAt),
    index("support_bot_turns_received_idx").on(t.receivedAt),
  ],
);

/**
 * Host support (apps/business): one Chatwoot contact per business user. The
 * `sourceId` is the Client API credential for that contact's conversations
 * and never leaves the server. FKs to Better Auth's `user` and
 * `organization` tables live in the SQL only, as for host_onboarding.
 *
 * Mirrors packages/db/drizzle/0025_business_support.sql; keep the two in sync.
 */
export const supportContacts = pgTable("support_contacts", {
  userId: text("user_id").primaryKey(),
  chatwootContactId: bigint("chatwoot_contact_id", { mode: "number" }).notNull(),
  sourceId: text("source_id").notNull(),
  pubsubToken: text("pubsub_token").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One row per host support ticket, which is always exactly one Chatwoot
 * conversation. Messages stay in Chatwoot; this holds what the business app
 * lists and badges, kept current by the support webhook.
 */
export const supportTickets = pgTable(
  "support_tickets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull(),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "set null" }),
    openedByUserId: text("opened_by_user_id"),
    /** Chatwoot display id: what its APIs and webhooks use, and the `#1234` hosts see. */
    chatwootConversationId: bigint("chatwoot_conversation_id", { mode: "number" }).notNull().unique(),
    category: text("category").notNull(),
    /** 'booking' | 'listing', enforced by a DB check constraint. */
    linkedType: text("linked_type"),
    linkedId: text("linked_id"),
    followUpOf: uuid("follow_up_of"),
    title: text("title").notNull(),
    /** 'pending' | 'open' | 'snoozed' | 'resolved' (Chatwoot's statuses). */
    status: text("status").notNull().default("pending"),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
    lastMessagePreview: text("last_message_preview"),
    /** 'contact' | 'agent_bot' | 'user'. */
    lastMessageSender: text("last_message_sender"),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }).notNull().defaultNow(),
    handedOffAt: timestamp("handed_off_at", { withTimezone: true }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    lastNotifiedAt: timestamp("last_notified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("support_tickets_org_activity_idx").on(table.organizationId, table.lastActivityAt.desc()),
    index("support_tickets_opener_activity_idx").on(table.openedByUserId, table.lastActivityAt.desc()),
    check(
      "support_tickets_status_check",
      sql`${table.status} IN ('pending', 'open', 'snoozed', 'resolved')`,
    ),
  ],
);

/**
 * A Chatwoot conversation made ahead of a host's first support message, one
 * per user, so Send only posts the message. Taken (deleted) by Send; resolved
 * and deleted by the nightly host-retention job once unused for 30 minutes.
 *
 * Mirrors packages/db/drizzle/0075_support_ticket_drafts.sql; keep the two in sync.
 */
export const supportTicketDrafts = pgTable(
  "support_ticket_drafts",
  {
    userId: text("user_id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    chatwootConversationId: bigint("chatwoot_conversation_id", { mode: "number" }).notNull().unique(),
    /** The custom attributes last written to the conversation. */
    attributes: jsonb("attributes").notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("support_ticket_drafts_created_idx").on(table.createdAt)],
);

/** Per-user read state for support tickets. */
export const supportTicketReads = pgTable(
  "support_ticket_reads",
  {
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => supportTickets.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.ticketId, table.userId] })],
);

// Note: relational query config (db.query.*) uses drizzle-orm v1's `defineRelations` API,
// which differs from the stable `relations()` helper. Add it here if/when a consumer needs
// db.query instead of the select/execute APIs used so far.

/**
 * Per-host onboarding progress for apps/business: which steps are done, the
 * data each step collected, and when the whole flow was completed.
 *
 * `user_id` is a Better Auth user id (text, FK to `"user"` with ON DELETE
 * CASCADE — deleting an account takes its onboarding record with it) and is
 * the primary key, which is what the `ON CONFLICT (user_id)` upserts in
 * `apps/business/app/(onboarding)/onboarding/actions.ts` rely on.
 *
 * `step_data` is a merge target, never overwritten wholesale: each save does
 * `step_data || $new::jsonb`, so unrelated keys survive. The Stripe connected
 * account id lives under it as `step_data->>'stripe_account_id'` rather than
 * in a column of its own — see STRIPE_SETUP.md.
 *
 * Declared here because it was previously only in the live database: nothing
 * in this repo described it, so `drizzle-kit push` read it as a table to drop
 * and a fresh environment came up without it at all.
 */
export const hostOnboarding = pgTable("host_onboarding", {
  /** Better Auth user id. */
  userId: text("user_id").primaryKey(),
  /** Step keys (see DbStep) already completed, deduped and sorted on write. */
  completedSteps: text("completed_steps").array().notNull().default([]),
  /** Accumulated per-step payloads, merged key-by-key. */
  stepData: jsonb("step_data").notNull().default({}),
  /**
   * Set when the wizard completes. Nothing gates on it any more: completion
   * lives on org_profile.onboarding_completed_at (0020). Kept only as a
   * dual-write so a rollback works; dropped in 0021.
   */
  onboardingCompletedAt: timestamp("onboarding_completed_at", { withTimezone: true }),
});

/**
 * A host's request to someone else to accept the Host Agreement for their
 * company (0071). One open request per host; a new one replaces the old.
 * Only the sha256 of the emailed token is stored. Deleted when the agreement
 * is accepted or when it expires (SIGN_REQUEST_TTL_DAYS). The FK to Better
 * Auth's `user` lives in the SQL only, as for host_onboarding.
 *
 * Mirrors packages/db/drizzle/0071_host_onboarding_redesign.sql; keep the two in sync.
 */
export const hostAgreementSignRequests = pgTable(
  "host_agreement_sign_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** Better Auth user id of the host who asked. */
    requestedByUserId: text("requested_by_user_id").notNull(),
    signerName: text("signer_name").notNull(),
    signerRole: text("signer_role").notNull(),
    signerEmail: text("signer_email").notNull(),
    /** The company named in the request; an acceptance after a name change is refused. */
    legalCompanyName: text("legal_company_name").notNull(),
    /** The agreement version asked for, `host-agreement@<version>`. */
    docId: text("doc_id").notNull(),
    /** sha256 of the token, as hex. */
    tokenHash: text("token_hash").notNull().unique("host_agreement_sign_requests_token_hash_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    unique("host_agreement_sign_requests_requester_key").on(table.requestedByUserId),
    index("host_agreement_sign_requests_expires_idx").on(table.expiresAt),
    check("host_agreement_sign_requests_signer_name_check", sql`length(${table.signerName}) <= 200`),
    check("host_agreement_sign_requests_signer_role_check", sql`length(${table.signerRole}) <= 200`),
    check("host_agreement_sign_requests_signer_email_check", sql`length(${table.signerEmail}) <= 320`),
    check("host_agreement_sign_requests_token_hash_check", sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
  ],
);

/**
 * Server-side evidence of cookie-consent decisions: append-only, one row per
 * event. The visitor's device decides whether analytics runs; this only
 * proves what was chosen. No IP address or user agent is stored.
 *
 * `userId` has no foreign key on purpose: the row outlives account deletion
 * as evidence, so erasure nulls the column and keeps the row.
 *
 * Mirrors packages/db/drizzle/0017_consent_log.sql; keep the two in sync.
 */
export const consentLog = pgTable(
  "consent_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** Random id minted on the device; identifies its consent record, not a person. */
    consentId: uuid("consent_id").notNull(),
    /** granted | denied | withdrawn | linked (CHECK constraint in the SQL). */
    eventType: text("event_type").notNull(),
    /** e.g. `{ "analytics": true }`. */
    categories: jsonb("categories").notNull(),
    /** `<CONSENT_VERSION>+<privacy document id>`, e.g. `2.0+privacy@2026-12-12/en`; the id names the site, see `@openbookings/analytics/consent-versions`. */
    bannerVersion: text("banner_version").notNull(),
    /** web | business. */
    app: text("app").notNull(),
    userId: text("user_id"),
    idempotencyKey: uuid("idempotency_key").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("consent_log_consent_id_idx").on(table.consentId, table.createdAt),
    index("consent_log_user_id_idx").on(table.userId).where(sql`${table.userId} IS NOT NULL`),
    check("consent_log_event_type_check", sql`${table.eventType} IN ('granted', 'denied', 'withdrawn', 'linked')`),
    check("consent_log_app_check", sql`${table.app} IN ('web', 'business')`),
  ],
);

/**
 * Optional contact details a guest adds on their account page (0028). Shared
 * with the host of each of the guest's bookings. `user_id` is a Better Auth
 * user id, FK to `"user"` with ON DELETE CASCADE.
 *
 * Mirrors packages/db/drizzle/0028_guest_profile.sql; keep the two in sync.
 */
export const guestProfile = pgTable("guest_profile", {
  userId: text("user_id").primaryKey(),
  phone: varchar("phone", { length: 32 }),
  addressLine1: varchar("address_line1", { length: 200 }),
  addressLine2: varchar("address_line2", { length: 200 }),
  postalCode: varchar("postal_code", { length: 20 }),
  city: varchar("city", { length: 100 }),
  country: char("country", { length: 2 }),
  /** The guest turned off review invitations and reminders (0038). */
  reviewEmailsOptOutAt: timestamp("review_emails_opt_out_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Rooms a guest has liked with the heart on a listing (0029). Private to the
 * guest: shown on account → Likes, never to hosts. `user_id` is a Better Auth
 * user id, FK to `"user"` with ON DELETE CASCADE, as is `room_id` to rooms.
 *
 * Mirrors packages/db/drizzle/0029_guest_room_likes.sql; keep the two in sync.
 */
export const guestRoomLikes = pgTable(
  "guest_room_likes",
  {
    userId: text("user_id").notNull(),
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.roomId] })],
);

/**
 * Verified guest reviews (0038): one per booking that took place. Who may
 * review is decided in @openbookings/pricing (reviews.ts). A deleted review
 * keeps its row (status 'deleted', no content) so the booking can't be
 * reviewed again.
 *
 * Mirrors packages/db/drizzle/0038_guest_reviews.sql; keep the two in sync.
 */
export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .unique()
      .references(() => bookings.id, { onDelete: "cascade" }),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    /** Better Auth user id. NULL once the author's account is deleted. */
    guestUserId: text("guest_user_id"),
    /** 1–10. NULL only on a deleted review. */
    score: smallint("score"),
    body: text("body"),
    language: text("language"),
    authorName: text("author_name").notNull(),
    authorCountry: char("author_country", { length: 2 }),
    /** First day of the check-out month. */
    stayMonth: date("stay_month").notNull(),
    roomLabel: text("room_label"),
    /** 'pending' | 'published' | 'hidden' | 'removed' | 'deleted', enforced by a DB check. */
    status: text("status").notNull().default("pending"),
    flaggedReason: text("flagged_reason"),
    /** 'session' | 'token' */
    submittedVia: text("submitted_via").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** The host marked it as needing no reply (0039). Cleared on undo. */
    replySkippedAt: timestamp("reply_skipped_at", { withTimezone: true }),
    replySkippedBy: text("reply_skipped_by"),
    /** The flagged pieces of text (0061), masked if it publishes by the deadline. */
    flaggedFragments: jsonb("flagged_fragments").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** The text as published by the deadline; public reads show it instead of body. */
    maskedBody: text("masked_body"),
    /** 'regex' | 'mistral' | 'unchecked', enforced by a DB check. */
    checkSource: text("check_source"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    /** A moderator's 'kept' | 'removed', enforced by a DB check. */
    decision: text("decision"),
    decisionRules: text("decision_rules").array(),
    decisionNote: text("decision_note"),
    /** 'check' | 'report': what brought it to the moderator (0068), enforced by a DB check. */
    decisionTrigger: text("decision_trigger"),
    /** A removal's ground: judged illegal under applicable law (0068). */
    decisionIllegal: boolean("decision_illegal").notNull().default(false),
    /** A moderator put the removed item back after an objection (0068). */
    restoredAt: timestamp("restored_at", { withTimezone: true }),
    /** Staff told the police about it (DSA art. 18, 0068); details on the audit row. */
    escalatedAt: timestamp("escalated_at", { withTimezone: true }),
    decidedBy: text("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    publishedByDeadline: boolean("published_by_deadline").notNull().default(false),
    /** When the 12-month purge deleted the original text (0061): null for a score-only review. */
    textPurgedAt: timestamp("text_purged_at", { withTimezone: true }),
    /** The one rewrite after a removal has been used (0061). */
    rewriteUsed: boolean("rewrite_used").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_reviews_property_published")
      .on(table.propertyId, table.publishedAt.desc())
      .where(sql`${table.status} = 'published'`),
    index("idx_reviews_guest").on(table.guestUserId).where(sql`${table.guestUserId} IS NOT NULL`),
    index("idx_reviews_pending").on(table.createdAt).where(sql`${table.status} = 'pending'`),
    check("reviews_score_unless_deleted", sql`${table.status} = 'deleted' OR ${table.score} IS NOT NULL`),
  ],
);

/** Review email state per booking (0038), claimed before every send. */
export const reviewInvitations = pgTable(
  "review_invitations",
  {
    bookingId: uuid("booking_id")
      .primaryKey()
      .references(() => bookings.id, { onDelete: "cascade" }),
    hostWarnedAt: timestamp("host_warned_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    attempts: smallint("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_review_invitations_reminder")
      .on(table.sentAt)
      .where(sql`${table.reminderSentAt} IS NULL AND ${table.sentAt} IS NOT NULL`),
  ],
);

/**
 * Replies to a review (0039): the public thread under it, host then guest
 * then host (nextReplyRole in @openbookings/pricing). A deleted reply keeps
 * its row without content. Private replies are messages with review_id.
 *
 * Mirrors packages/db/drizzle/0039_review_replies.sql; keep the two in sync.
 */
export const reviewReplies = pgTable(
  "review_replies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    reviewId: uuid("review_id")
      .notNull()
      .references(() => reviews.id, { onDelete: "cascade" }),
    /** 'host' | 'guest', enforced by a DB check. */
    authorRole: text("author_role").notNull(),
    /** Who wrote or last edited it. Never shown publicly. */
    authorUserId: text("author_user_id"),
    /** Up to 1,000 characters. NULL only on a deleted reply. */
    body: text("body"),
    /** 'pending' | 'published' | 'hidden' | 'removed' | 'deleted', enforced by a DB check. */
    status: text("status").notNull(),
    flaggedReason: text("flagged_reason"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** The flagged pieces of text (0061), masked if it publishes by the deadline. */
    flaggedFragments: jsonb("flagged_fragments").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** The text as published by the deadline; public reads show it instead of body. */
    maskedBody: text("masked_body"),
    /** 'regex' | 'mistral' | 'unchecked', enforced by a DB check. */
    checkSource: text("check_source"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    /** A moderator's 'kept' | 'removed', enforced by a DB check. */
    decision: text("decision"),
    decisionRules: text("decision_rules").array(),
    decisionNote: text("decision_note"),
    /** 'check' | 'report': what brought it to the moderator (0068), enforced by a DB check. */
    decisionTrigger: text("decision_trigger"),
    /** A removal's ground: judged illegal under applicable law (0068). */
    decisionIllegal: boolean("decision_illegal").notNull().default(false),
    /** A moderator put the removed item back after an objection (0068). */
    restoredAt: timestamp("restored_at", { withTimezone: true }),
    /** Staff told the police about it (DSA art. 18, 0068); details on the audit row. */
    escalatedAt: timestamp("escalated_at", { withTimezone: true }),
    decidedBy: text("decided_by"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    publishedByDeadline: boolean("published_by_deadline").notNull().default(false),
    /** When the 12-month purge deleted the original text (0061). */
    textPurgedAt: timestamp("text_purged_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("idx_review_replies_review").on(table.reviewId, table.createdAt),
    index("idx_review_replies_pending").on(table.createdAt).where(sql`${table.status} = 'pending'`),
    check("review_replies_body_unless_deleted", sql`${table.status} IN ('deleted', 'removed') OR ${table.body} IS NOT NULL`),
  ],
);

/**
 * Reports of a published review or reply (0061), by a host or the public,
 * against one rule. One open report per reporter per item. Deleted 12 months
 * after the decision.
 *
 * Mirrors packages/db/drizzle/0061_review_moderation.sql; keep the two in sync.
 */
export const reviewReports = pgTable(
  "review_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    reviewId: uuid("review_id")
      .notNull()
      .references(() => reviews.id, { onDelete: "cascade" }),
    replyId: uuid("reply_id").references(() => reviewReplies.id, { onDelete: "cascade" }),
    /** 'host' | 'public', enforced by a DB check. */
    reporterKind: text("reporter_kind").notNull(),
    reporterUserId: text("reporter_user_id"),
    reporterOrgId: text("reporter_org_id"),
    reporterEmail: text("reporter_email"),
    /** The name the reporter gave, if any (0068). */
    reporterName: text("reporter_name"),
    /** 'rule' | 'illegal' (0068), enforced by a DB check. */
    reasonKind: text("reason_kind").notNull().default("rule"),
    /** One of REVIEW_RULE_IDS (@openbookings/pricing) for a 'rule' report; NULL for 'illegal' (0068). */
    rule: text("rule"),
    /** The reporter's note; for an 'illegal' report, their explanation (at least 30 characters, 0068). */
    note: text("note"),
    /** The reporter confirmed the report is accurate and complete (DSA art. 16(2)(d), 0068). */
    goodFaith: boolean("good_faith").notNull().default(false),
    /** The public page the item was on when reported (0068). */
    pageUrl: text("page_url"),
    /** 'open' | 'upheld' | 'dismissed', enforced by a DB check. */
    status: text("status").notNull().default("open"),
    /** 'deleted' | 'rewritten': dismissed because the item went, not by a decision (0068). */
    closedReason: text("closed_reason"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_review_reports_open_per_reporter")
      .on(
        table.reviewId,
        sql`coalesce(${table.replyId}::text, '')`,
        sql`coalesce(${table.reporterOrgId}, ${table.reporterEmail}, ${table.reporterUserId})`,
      )
      .where(sql`${table.status} = 'open'`),
    index("idx_review_reports_open").on(table.status).where(sql`${table.status} = 'open'`),
    index("idx_review_reports_review").on(table.reviewId),
  ],
);

const bytea = customType<{ data: Buffer }>({
  dataType() {
    return "bytea";
  },
});

/** Emailed review links (0038). Only the SHA-256 of each token is kept. */
export const reviewTokens = pgTable(
  "review_tokens",
  {
    tokenHash: bytea("token_hash").primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("idx_review_tokens_booking").on(table.bookingId)],
);

/**
 * Commission invoicing (0036). Billing records are kept 7+ years: every FK is
 * ON DELETE RESTRICT and none of these hold guest personal data. The
 * `organization` FKs (`billing_entity_id`, `organization_id`) live in the SQL
 * only, as for support_tickets. Money is signed integer cents, read as bigint.
 *
 * Mirrors packages/db/drizzle/0036_commission_invoices.sql; keep the two in sync.
 */
export const billingProfiles = pgTable("billing_profiles", {
  // FK to "organization"(id) ON DELETE RESTRICT, in the SQL only.
  organizationId: text("organization_id").primaryKey(),
  legalName: text("legal_name"),
  addressLine1: text("address_line1"),
  addressLine2: text("address_line2"),
  postalCode: text("postal_code"),
  city: text("city"),
  countryCode: char("country_code", { length: 2 }),
  vatId: text("vat_id"),
  kvkNumber: text("kvk_number"),
  vatIdCheckedAt: timestamp("vat_id_checked_at", { withTimezone: true }),
  vatIdValid: boolean("vat_id_valid"),
  viesRequestId: text("vies_request_id"),
  billingEmail: text("billing_email"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const invoiceSequences = pgTable("invoice_sequences", {
  series: text("series").primaryKey(),
  nextValue: integer("next_value").notNull().default(1),
});

export const invoiceRuns = pgTable(
  "invoice_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    periodStart: date("period_start").notNull(),
    /** 'backfill' | 'draft' | 'issue' | 'store' | 'deliver' | 'report', enforced by a DB check. */
    step: text("step").notNull(),
    /** 'running' | 'succeeded' | 'blocked' | 'failed', enforced by a DB check. */
    status: text("status").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    report: jsonb("report"),
  },
  (table) => [index("invoice_runs_period_idx").on(table.periodStart, table.step, table.startedAt.desc())],
);

/**
 * Invoices and credit notes. Once `status` leaves 'draft' a trigger freezes
 * everything but the delivery state (status issued to sent, the pdf/csv keys
 * once, sent_at, email_message_id); only a draft can be deleted.
 */
export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    runId: uuid("run_id").references(() => invoiceRuns.id, { onDelete: "restrict" }),
    // FK to "organization"(id) ON DELETE RESTRICT, in the SQL only.
    billingEntityId: text("billing_entity_id").notNull(),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    /** 'invoice' | 'credit_note' */
    docType: text("doc_type").notNull(),
    /** 'draft' | 'issued' | 'sent' */
    status: text("status").notNull().default("draft"),
    series: text("series"),
    sequenceNumber: integer("sequence_number"),
    number: text("number").unique(),
    issuedOn: date("issued_on"),
    seller: jsonb("seller"),
    buyer: jsonb("buyer"),
    vatTreatment: text("vat_treatment").$type<VatTreatment>().notNull(),
    vatRateBp: integer("vat_rate_bp").notNull(),
    feeCount: integer("fee_count").notNull().default(0),
    feeBaseTotal: bigint("fee_base_total", { mode: "bigint" }).notNull().default(sql`0`),
    feeGrossTotal: bigint("fee_gross_total", { mode: "bigint" }).notNull().default(sql`0`),
    refundCount: integer("refund_count").notNull().default(0),
    refundBaseTotal: bigint("refund_base_total", { mode: "bigint" }).notNull().default(sql`0`),
    refundGrossTotal: bigint("refund_gross_total", { mode: "bigint" }).notNull().default(sql`0`),
    refersToInvoiceNumbers: text("refers_to_invoice_numbers").array().notNull().default(sql`'{}'`),
    netTotal: bigint("net_total", { mode: "bigint" }).notNull(),
    vatTotal: bigint("vat_total", { mode: "bigint" }).notNull(),
    grossTotal: bigint("gross_total", { mode: "bigint" }).notNull(),
    vatCollected: bigint("vat_collected", { mode: "bigint" }).notNull(),
    vatRoundingDiff: bigint("vat_rounding_diff", { mode: "bigint" }).notNull(),
    pdfKey: text("pdf_key"),
    pdfSha256: text("pdf_sha256"),
    csvKey: text("csv_key"),
    csvSha256: text("csv_sha256"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    emailMessageId: text("email_message_id"),
  },
  (table) => [
    unique("invoices_entity_period_key").on(table.billingEntityId, table.periodStart),
    index("invoices_run_idx").on(table.runId),
  ],
);

/**
 * The commission ledger: one row per Stripe application fee and per fee
 * refund. Append-only; the only change a row takes is `invoiceId` going from
 * NULL to a value. A 'returned' payment (never a booking) is never invoiced.
 */
export const commissionEntries = pgTable(
  "commission_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** 'fee' | 'fee_refund' */
    kind: text("kind").notNull(),
    // FK to "organization"(id) ON DELETE RESTRICT, in the SQL only.
    billingEntityId: text("billing_entity_id").notNull(),
    propertyId: uuid("property_id").references(() => properties.id, { onDelete: "restrict" }),
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "restrict" }),
    bookingIntentId: uuid("booking_intent_id").references(() => bookingIntents.id, { onDelete: "restrict" }),
    bookingRef: text("booking_ref"),
    stayStart: date("stay_start"),
    stayEnd: date("stay_end"),
    stripeAccountId: text("stripe_account_id").notNull(),
    stripeApplicationFeeId: text("stripe_application_fee_id").notNull(),
    stripeFeeRefundId: text("stripe_fee_refund_id"),
    stripePaymentRef: text("stripe_payment_ref"),
    baseAmount: bigint("base_amount", { mode: "bigint" }).notNull(),
    commissionNet: bigint("commission_net", { mode: "bigint" }).notNull(),
    vatRateBp: integer("vat_rate_bp").notNull(),
    vatAmount: bigint("vat_amount", { mode: "bigint" }).notNull(),
    grossAmount: bigint("gross_amount", { mode: "bigint" }).notNull(),
    vatTreatment: text("vat_treatment").$type<VatTreatment>().notNull(),
    currency: text("currency").notNull().default("eur"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    invoiceId: uuid("invoice_id").references(() => invoices.id, { onDelete: "restrict" }),
    refundsEntryId: uuid("refunds_entry_id").references((): AnyPgColumn => commissionEntries.id, {
      onDelete: "restrict",
    }),
    /** 'booked' | 'returned' */
    disposition: text("disposition").notNull(),
    amountMismatch: boolean("amount_mismatch").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("commission_entries_fee_uidx")
      .on(table.stripeApplicationFeeId)
      .where(sql`${table.kind} = 'fee'`),
    uniqueIndex("commission_entries_fee_refund_uidx").on(table.stripeFeeRefundId),
    index("commission_entries_entity_time_idx").on(table.billingEntityId, table.occurredAt),
    index("commission_entries_invoice_idx").on(table.invoiceId),
    index("commission_entries_booking_idx").on(table.bookingId),
  ],
);

/**
 * One computed month of analytics facts per hotel (0057). Emptied by triggers
 * whenever a booking, refund, commission entry, inventory row or room that
 * feeds the month changes; `generation` is the value of
 * `analytics_month_generation` the build started from.
 */
export const analyticsMonthCache = pgTable(
  "analytics_month_cache",
  {
    hotelId: uuid("hotel_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    month: date("month").notNull(),
    version: integer("version").notNull(),
    generation: bigint("generation", { mode: "bigint" }).notNull(),
    /** The hotel sentinel generation (`analytics_month_generation` month 0001-01-01) at build time. */
    hotelGeneration: bigint("hotel_generation", { mode: "bigint" }).notNull().default(sql`0`),
    facts: jsonb("facts").notNull(),
    builtAt: timestamp("built_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.hotelId, table.month] })],
);

/** Bumped by the same triggers on every touch of a month, so a build that started before a change is not stored (0057). */
export const analyticsMonthGeneration = pgTable(
  "analytics_month_generation",
  {
    hotelId: uuid("hotel_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    month: date("month").notNull(),
    generation: bigint("generation", { mode: "bigint" }).notNull().default(sql`0`),
  },
  (table) => [primaryKey({ columns: [table.hotelId, table.month] })],
);

/** An app (SiteMinder) connected to a property (0079). Only a hash of its key is stored. */
export const appInstallations = pgTable(
  "app_installations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    propertyId: uuid("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    appKey: text("app_key").notNull(),
    status: text("status").notNull(),
    keyHash: text("key_hash").notNull().unique(),
    keyLast4: text("key_last4").notNull(),
    connectedAt: timestamp("connected_at", { withTimezone: true }).notNull(),
    connectedBy: text("connected_by"),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("app_installations_one_active_per_property").on(table.propertyId).where(sql`${table.status} = 'active'`),
    check("app_installations_app_key_check", sql`${table.appKey} IN ('siteminder')`),
    check("app_installations_status_check", sql`${table.status} IN ('active','disconnected')`),
  ],
);

/** Units left per room and night, as last pushed by the app (0079). */
export const appInventory = pgTable(
  "app_inventory",
  {
    roomId: uuid("room_id")
      .notNull()
      .references(() => rooms.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    unitsLeft: integer("units_left").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.roomId, table.date] }),
    check("app_inventory_units_left_check", sql`${table.unitsLeft} >= 0`),
  ],
);

/** Price per rate plan and night, cents, as last pushed by the app (0079). */
export const appRates = pgTable(
  "app_rates",
  {
    ratePlanId: uuid("rate_plan_id")
      .notNull()
      .references(() => ratePlans.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    priceCents: bigint("price_cents", { mode: "number" }).notNull(),
    extraAdultCents: bigint("extra_adult_cents", { mode: "number" }),
    extraChildCents: bigint("extra_child_cents", { mode: "number" }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.ratePlanId, table.date] }),
    check("app_rates_price_cents_check", sql`${table.priceCents} >= 0`),
  ],
);

/** Restrictions per rate plan and night, as last pushed by the app (0079). */
export const appRestrictions = pgTable(
  "app_restrictions",
  {
    ratePlanId: uuid("rate_plan_id")
      .notNull()
      .references(() => ratePlans.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    isClosed: boolean("is_closed").notNull().default(false),
    closedToArrival: boolean("closed_to_arrival").notNull().default(false),
    closedToDeparture: boolean("closed_to_departure").notNull().default(false),
    minStayArrival: integer("min_stay_arrival"),
    maxStayArrival: integer("max_stay_arrival"),
    minStayThrough: integer("min_stay_through"),
    maxStayThrough: integer("max_stay_through"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.ratePlanId, table.date] })],
);

/** Whether a booking reached an installation's app (0079). */
export const appBookingDelivery = pgTable(
  "app_booking_delivery",
  {
    installationId: uuid("installation_id")
      .notNull()
      .references(() => appInstallations.id),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    detail: text("detail"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * When the hotel was emailed about this row being in needs_attention (and
     * we were warned). Cleared when the row leaves needs_attention, so each
     * move into it mails once.
     */
    mailedAt: timestamp("mailed_at", { withTimezone: true }),
    /** When a sender took on that mail; a claim nobody settled runs out. */
    mailClaimedAt: timestamp("mail_claimed_at", { withTimezone: true }),
    /** When sending that mail first failed; the claim is released for a retry, and we are told once. */
    mailFailedAt: timestamp("mail_failed_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.installationId, table.bookingId] }),
    index("idx_app_booking_delivery_booking").on(table.bookingId),
    check(
      "app_booking_delivery_status_check",
      sql`${table.status} IN ('pending','delivered','retrying','needs_attention','not_sent')`,
    ),
  ],
);

/**
 * A host's backup codes: 10 per set, single-use. Only a plain SHA-256 hash of
 * the code is stored. `user_id` is a Better Auth user id (text, FK to
 * `"user"` with ON DELETE CASCADE). `"user".passkey_setup_skipped_at` and
 * `"user".backup_codes_saved_at` are not mirrored: `"user"` is a Better Auth
 * table, read and written with raw SQL.
 *
 * Mirrors packages/db/drizzle/0076_host_passkeys.sql; keep the two in sync.
 */
export const hostBackupCodes = pgTable(
  "host_backup_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id").notNull(),
    codeHash: text("code_hash").notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique("host_backup_codes_user_id_code_hash_key").on(table.userId, table.codeHash)],
);

/**
 * Addresses, domains and extensions our email provider won't deliver to, as
 * hashes (email-suppressions.ts).
 *
 * Mirrors packages/db/drizzle/0081_email_suppressions.sql; keep the two in sync.
 */
export const emailSuppressions = pgTable(
  "email_suppressions",
  {
    suppressionId: text("suppression_id").primaryKey(),
    valueHash: text("value_hash").notNull(),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("email_suppressions_value_hash_idx").on(table.valueHash),
    check("email_suppressions_value_hash_check", sql`${table.valueHash} ~ '^[0-9a-f]{64}$'`),
  ],
);
