import {
  userOwnsProperty,
  userOwnsRatePlan,
  userOwnsRoom,
  type SessionLike,
} from "@openbookings/authz";
import { query as dbQuery, queryOne as dbQueryOne, withTransaction } from "@openbookings/db";
import type { z } from "zod";
import {
  currentPropertyPin,
  getCurrentProperty,
  pinnedAccess,
  switchedReason,
  type PinnedAccess,
  type PropertyPin,
} from "@/lib/current-property";
import { purgePropertyPage, type PurgeTarget } from "@/lib/purge-property-page";
import type { FormState } from "../../_lib/editor";
import { canPublish } from "./completion";
import { LIMITS, BED_TYPE_KEYS } from "./constants";
import { bedLabel, catalogLabelsFor, copyName } from "./derive";
import { loadRoomEditor } from "./query";
import { amenitiesSchema, identitySchema, rateSchema, spaceSchema } from "./schema";
import type { RoomEditorData } from "./types";
import {
  GUARD_COLUMNS,
  guardRate,
  nonRefundableWarnings,
  nonRefundableWarningText,
  type GuardRate,
  type GuardRow,
  type NonRefundableWarning,
} from "./refundable-guard";

/**
 * Every write the Rooms editor makes, minus the Next.js plumbing.
 *
 * Kept apart from actions.ts so each one can run against a fake database: the
 * "use server" wrappers there only resolve the session and revalidate. That is
 * what lets the test prove a non-owner is refused before anything is written.
 *
 * The authorization rule is the one the Property editor and R&A follow: every
 * id in a request is attacker-controlled, so ownership goes through
 * @openbookings/authz on every call (org membership included), and a failed
 * check reads exactly like an id that does not exist. Every check is pinned to
 * the current hotel (`deps.pin`): a stale tab still showing another hotel is
 * refused, with `reason: "property-switched"` where the result can carry it.
 */

type Query = <T>(text: string, values?: unknown[]) => Promise<T[]>;
type QueryOne = <T>(text: string, values?: unknown[]) => Promise<T | null>;
type Tx = { query: Query; queryOne: QueryOne };

export interface MutationDeps {
  query: Query;
  queryOne: QueryOne;
  /** Runs `fn` atomically. Statements must go through the `tx` it is handed. */
  transaction: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
  /** Drops the guest listing page's cache; must never throw. */
  purge: (target: PurgeTarget) => Promise<void>;
  loadRoom: (session: SessionLike, roomId: string) => Promise<RoomEditorData | null>;
  /** The current hotel every ownership check is pinned to. */
  pin: () => Promise<PropertyPin>;
}

const defaultDeps: MutationDeps = {
  query: dbQuery,
  queryOne: dbQueryOne,
  transaction: (fn) =>
    withTransaction((client) =>
      fn({
        query: async <T>(text: string, values?: unknown[]) =>
          (await client.query(text, values)).rows as T[],
        queryOne: async <T>(text: string, values?: unknown[]) =>
          ((await client.query(text, values)).rows[0] ?? null) as T | null,
      }),
    ),
  purge: (target) => purgePropertyPage(target),
  loadRoom: async (session, roomId) => loadRoomEditor(session, (await getCurrentProperty())?.propertyId ?? null, roomId),
  pin: currentPropertyPin,
};

export type Result<Extra = object> =
  | ({ ok: true } & Extra)
  | {
      ok: false;
      error: string;
      code?: "future_bookings" | "last_active_rate" | "non_refundable";
      /**
       * With `code: "non_refundable"`: nothing is wrong, but the change leaves
       * these Non-refundable rates at or above their comparable refundable
       * rate. Sending it again confirmed saves it.
       */
      warnings?: NonRefundableWarning[];
      /** The target is on another hotel than the current one (a stale tab). */
      reason?: "property-switched";
    };

/** What the rate Sheet's save returns: a form state, plus warnings to confirm when there are any. */
export type RateFormState = FormState<RateValues> & { nonRefundable?: NonRefundableWarning[] };

/** Thrown, not returned, from the form actions — the same as the Property editor's authorize(). */
export class NotFoundError extends Error {
  constructor() {
    // Deliberately not "forbidden": a host must not be able to probe which ids exist.
    super("Not found");
  }
}

/**
 * Bookings that still hold a room: everything not cancelled or no-show whose
 * check-out is after today in the property's own timezone. Wider than R&A's
 * "booked" (confirmed and completed): a pending booking is a guest at
 * checkout, and archiving or shrinking a room underneath them is the failure
 * this guard exists for.
 */
// Compared as text: 'checked_in' is added by 0027, and Postgres refuses a new
// enum value (even as a literal) in the transaction that added it, which is
// how the DB-backed tests apply pending migrations.
const HOLDING_STATUSES = `('pending', 'confirmed', 'checked_in', 'completed')`;
const PROPERTY_TODAY = `(now() AT TIME ZONE p.timezone)::date`;

function fieldErrors(error: z.ZodError): Record<string, string[]> {
  return error.flatten().fieldErrors as Record<string, string[]>;
}

const toCents = (stored: string | null) => (stored === null ? null : Number(stored));

const str = (formData: FormData, key: string) => String(formData.get(key) ?? "");

/** userOwnsProperty / userOwnsRoom / userOwnsRatePlan, pinned to the current hotel. */
async function ownsProperty(session: SessionLike, propertyId: string, deps: MutationDeps): Promise<PinnedAccess> {
  if (!propertyId) return "denied";
  return pinnedAccess(await deps.pin(), (pin) => userOwnsProperty(session, propertyId, { queryOne: deps.queryOne, ...pin }));
}

async function ownsRoom(session: SessionLike, roomId: string, deps: MutationDeps): Promise<PinnedAccess> {
  if (!roomId) return "denied";
  return pinnedAccess(await deps.pin(), (pin) => userOwnsRoom(session, roomId, { queryOne: deps.queryOne, ...pin }));
}

async function ownsRatePlan(session: SessionLike, ratePlanId: string, deps: MutationDeps): Promise<PinnedAccess> {
  if (!ratePlanId) return "denied";
  return pinnedAccess(await deps.pin(), (pin) =>
    userOwnsRatePlan(session, ratePlanId, { queryOne: deps.queryOne, ...pin }),
  );
}

async function requireRoom(
  session: SessionLike,
  roomId: string,
  deps: MutationDeps,
): Promise<{ id: string; is_active: boolean }> {
  if ((await ownsRoom(session, roomId, deps)) !== "ok") throw new NotFoundError();
  // Archived rooms are read-only. Same refusal as an unknown id.
  const row = await deps.queryOne<{ id: string; is_active: boolean }>(
    `SELECT id, is_active FROM rooms WHERE id = $1 AND archived_at IS NULL`,
    [roomId],
  );
  if (!row) throw new NotFoundError();
  return row;
}

// ─────────────────────────────────────────────
// Room type lifecycle
// ─────────────────────────────────────────────

/**
 * A new room type starts as a draft (`is_active = false`, which is what guests
 * and search filter on) at the end of the list. The placeholder values are
 * the column's NOT NULL minimums; the editor's completion rules — not these
 * defaults — decide when it can go live.
 */
export async function createRoom(
  session: SessionLike,
  propertyId: string,
  deps: MutationDeps = defaultDeps,
): Promise<Result<{ roomId: string }>> {
  const access = await ownsProperty(session, propertyId, deps);
  if (access !== "ok") return { ok: false, error: "Property not found", ...switchedReason(access) };

  const row = await deps.queryOne<{ id: string }>(
    `INSERT INTO rooms
       (property_id, name, base_occupancy, max_adults, max_children, total_units,
        is_active, amenity_keys, sort_order)
     VALUES ($1, 'New room type', 2, 2, 0, 1, false, '{}'::text[],
       (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM rooms WHERE property_id = $1))
     RETURNING id`,
    [propertyId],
  );
  return { ok: true, roomId: row!.id };
}

async function futureRoomBookings(roomId: string, deps: Pick<MutationDeps, "queryOne">) {
  const row = await deps.queryOne<{ n: number }>(
    `SELECT COUNT(DISTINCT b.id)::int AS n
     FROM reservations res
     JOIN bookings b   ON b.id = res.booking_id
     JOIN rooms r      ON r.id = res.room_id
     JOIN properties p ON p.id = r.property_id
     WHERE res.room_id = $1
       AND b.status::text IN ${HOLDING_STATUSES}
       AND res.cancelled_at IS NULL
       AND b.check_out_date > ${PROPERTY_TODAY}`,
    [roomId],
  );
  return row?.n ?? 0;
}

/**
 * Archive, never delete: reservations reference the room. Refused while any
 * booking still holds it, because the guest is still coming — the host is
 * offered Unpublish instead, which stops new sales and keeps the booking whole.
 */
export async function archiveRoom(
  session: SessionLike,
  roomId: string,
  deps: MutationDeps = defaultDeps,
): Promise<Result> {
  const access = await ownsRoom(session, roomId, deps);
  if (access !== "ok") return { ok: false, error: "Room type not found", ...switchedReason(access) };

  const upcoming = await futureRoomBookings(roomId, deps);
  if (upcoming > 0) {
    return {
      ok: false,
      code: "future_bookings",
      error: `This room has ${upcoming} upcoming booking${upcoming === 1 ? "" : "s"}, so it cannot be archived. Unpublish it instead to stop new bookings.`,
    };
  }

  await deps.query(
    `UPDATE rooms SET archived_at = NOW(), is_active = false, updated_at = NOW()
     WHERE id = $1 AND archived_at IS NULL`,
    [roomId],
  );
  await deps.purge({ roomId });
  return { ok: true };
}

/**
 * Persist a drag-and-drop order. The UPDATE is scoped to the property, so an
 * id smuggled in from another property matches nothing — and a count that
 * does not line up refuses the whole reorder rather than half-applying it.
 */
export async function reorderRooms(
  session: SessionLike,
  propertyId: string,
  orderedIds: string[],
  deps: MutationDeps = defaultDeps,
): Promise<Result> {
  const access = await ownsProperty(session, propertyId, deps);
  if (access !== "ok") return { ok: false, error: "Property not found", ...switchedReason(access) };
  const ids = [...new Set(orderedIds)];
  if (ids.length === 0 || ids.length !== orderedIds.length || ids.length > 500) {
    return { ok: false, error: "That order could not be saved." };
  }
  if (!ids.every((id) => /^[0-9a-f-]{36}$/i.test(id))) {
    return { ok: false, error: "That order could not be saved." };
  }

  const saved = await deps.transaction(async (tx) => {
    const updated = await tx.query<{ id: string }>(
      `UPDATE rooms r SET sort_order = (t.ord - 1)::smallint, updated_at = NOW()
       FROM UNNEST($2::uuid[]) WITH ORDINALITY AS t(id, ord)
       WHERE r.id = t.id AND r.property_id = $1 AND r.archived_at IS NULL
       RETURNING r.id`,
      [propertyId, ids],
    );
    if (updated.length !== ids.length) throw new ReorderMismatch();
    return true;
  }).catch((error) => {
    if (error instanceof ReorderMismatch) return false;
    throw error;
  });

  if (!saved) return { ok: false, error: "Your rooms changed in the meantime. Reload and try again." };
  await deps.purge({ propertyId });
  return { ok: true };
}

class ReorderMismatch extends Error {}

/**
 * Publishing re-checks completeness against freshly loaded data: the client's
 * idea of "all five sections done" is a convenience, not an authority.
 * Un-publishing is never gated.
 */
export async function setRoomPublished(
  session: SessionLike,
  roomId: string,
  published: boolean,
  deps: MutationDeps = defaultDeps,
): Promise<Result> {
  const access = await ownsRoom(session, roomId, deps);
  if (access !== "ok") return { ok: false, error: "Room type not found", ...switchedReason(access) };

  if (published) {
    const data = await deps.loadRoom(session, roomId);
    if (!data || !canPublish(data)) {
      return { ok: false, error: "Finish every section before publishing." };
    }
  }

  await deps.query(
    `UPDATE rooms SET is_active = $1, updated_at = NOW() WHERE id = $2 AND archived_at IS NULL`,
    [published, roomId],
  );
  await deps.purge({ roomId });
  return { ok: true };
}

// ─────────────────────────────────────────────
// Room sections — useActionState form actions
// ─────────────────────────────────────────────

export async function saveRoomIdentity(
  session: SessionLike,
  formData: FormData,
  deps: MutationDeps = defaultDeps,
): Promise<FormState<{ name: string; description: string }>> {
  const roomId = str(formData, "roomId");
  const values = { name: str(formData, "name"), description: str(formData, "description") };

  await requireRoom(session, roomId, deps);

  const parsed = identitySchema.safeParse(values);
  if (!parsed.success) return { values, errors: fieldErrors(parsed.error), success: false };

  await deps.query(
    `UPDATE rooms SET name = $1, description = $2, updated_at = NOW() WHERE id = $3`,
    [parsed.data.name, parsed.data.description, roomId],
  );
  await deps.purge({ roomId });
  return { values, errors: null, success: true };
}

export type SpaceValues = {
  sizeM2: string;
  maxAdults: string;
  maxChildren: string;
  units: string;
  baseOccupancy: string;
  extraAdultFee: string;
  extraChildFee: string;
  /** Switches post "on" or nothing; kept as "" when off. */
  cotsOn: string;
  cotsMax: string;
  cotFee: string;
  extraBedsOn: string;
  extraBedsMax: string;
  extraBedFee: string;
  cotAndExtraBedTogether: string;
} & Record<`bed_${string}`, string>;

const SPACE_EXTRA_FIELDS = [
  "baseOccupancy",
  "extraAdultFee",
  "extraChildFee",
  "cotsOn",
  "cotsMax",
  "cotFee",
  "extraBedsOn",
  "extraBedsMax",
  "extraBedFee",
  "cotAndExtraBedTogether",
] as const;

/**
 * The highest number of this room's units held on any single future night.
 * Counted per night, not per booking, because that is the grain availability
 * is computed at: two overlapping one-unit bookings need two units.
 */
async function peakFutureUnits(roomId: string, deps: Pick<MutationDeps, "queryOne">) {
  return deps.queryOne<{ date: string; units: number }>(
    `SELECT d::date::text AS date, COUNT(*)::int AS units
     FROM reservations res
     JOIN bookings b   ON b.id = res.booking_id
     JOIN rooms r      ON r.id = res.room_id
     JOIN properties p ON p.id = r.property_id
     CROSS JOIN LATERAL generate_series(
       GREATEST(b.check_in_date, ${PROPERTY_TODAY}),
       b.check_out_date - 1,
       INTERVAL '1 day'
     ) AS d
     WHERE res.room_id = $1
       AND b.status::text IN ${HOLDING_STATUSES}
       AND res.cancelled_at IS NULL
       AND b.check_out_date > ${PROPERTY_TODAY}
     GROUP BY d
     ORDER BY units DESC, d
     LIMIT 1`,
    [roomId],
  );
}

const longDate = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );

/**
 * `total_units` is the baseline R&A computes availability from, so this is
 * the one place the units count is written. It cannot drop below what is
 * already booked on some future night: that would sell rooms that do not
 * exist. The refusal names the night, so the host knows where to look.
 */
export async function saveRoomSpace(
  session: SessionLike,
  formData: FormData,
  deps: MutationDeps = defaultDeps,
): Promise<FormState<SpaceValues>> {
  const roomId = str(formData, "roomId");
  const values = {
    sizeM2: str(formData, "sizeM2"),
    maxAdults: str(formData, "maxAdults"),
    maxChildren: str(formData, "maxChildren"),
    units: str(formData, "units"),
    ...Object.fromEntries(SPACE_EXTRA_FIELDS.map((k) => [k, str(formData, k)])),
    ...Object.fromEntries(BED_TYPE_KEYS.map((k) => [`bed_${k}`, str(formData, `bed_${k}`) || "0"])),
  } as SpaceValues;

  await requireRoom(session, roomId, deps);
  const stored = await deps.queryOne<{ managed: boolean; extra_adult: string | null; extra_child: string | null }>(
    `SELECT EXISTS (
              SELECT 1 FROM app_installations ai WHERE ai.property_id = r.property_id AND ai.status = 'active'
            ) AS managed,
            r.extra_adult_fee_cents::text AS extra_adult, r.extra_child_fee_cents::text AS extra_child
       FROM rooms r WHERE r.id = $1`,
    [roomId],
  );

  const parsed = spaceSchema.safeParse({
    ...values,
    beds: Object.fromEntries(BED_TYPE_KEYS.map((k) => [k, values[`bed_${k}`]])),
  });
  if (!parsed.success) return { values, errors: fieldErrors(parsed.error), success: false };
  const d = parsed.data;
  // A connected app sets the extra guest fees (they travel with its rates), so
  // the stored ones stay whatever this form carries; the rest of the form saves.
  const keepAppFees = stored?.managed === true;
  const extraAdultFeeCents = keepAppFees ? toCents(stored.extra_adult) : d.extraAdultFeeCents;
  const extraChildFeeCents = keepAppFees ? toCents(stored.extra_child) : d.extraChildFeeCents;

  const peak = await peakFutureUnits(roomId, deps);
  if (peak && d.units < peak.units) {
    return {
      values,
      errors: {
        units: [
          `${peak.units} unit${peak.units === 1 ? " is" : "s are"} already booked on ${longDate(peak.date)}. Set at least ${peak.units}.`,
        ],
      },
      success: false,
    };
  }

  await deps.query(
    `UPDATE rooms
     SET size_sqm = $1, bed_config = $2::jsonb, bed_type = $3,
         max_adults = $4, max_children = $5, total_units = $6,
         base_occupancy = $8, extra_adult_fee_cents = $9, extra_child_fee_cents = $10,
         cots_max = $11, cot_fee_cents = $12, extra_beds_max = $13, extra_bed_fee_cents = $14,
         cot_and_extra_bed_together = $15, updated_at = NOW()
     WHERE id = $7`,
    [
      d.sizeM2,
      JSON.stringify(d.beds),
      // The guest card still reads the free-text column, so it carries the
      // derived label rather than going stale.
      bedLabel(d.beds).slice(0, 100),
      d.maxAdults,
      d.maxChildren,
      d.units,
      roomId,
      d.baseOccupancy,
      extraAdultFeeCents,
      extraChildFeeCents,
      d.cotsMax,
      d.cotFeeCents,
      d.extraBedsMax,
      d.extraBedFeeCents,
      d.cotAndExtraBedTogether,
    ],
  );
  await deps.purge({ roomId });
  return { values, errors: null, success: true };
}

/**
 * Saves the keys, then mirrors the featured ones into `room_amenities`, the
 * table the guest room card reads its chips from today. Only keys with a row
 * in the shared catalogue can be mirrored; the rest wait for the guest app to
 * read `featured_amenity_keys` directly.
 */
export async function saveRoomAmenities(
  session: SessionLike,
  formData: FormData,
  deps: MutationDeps = defaultDeps,
): Promise<FormState<{ amenityKeys: string[]; featuredAmenityKeys: string[] }>> {
  const roomId = str(formData, "roomId");
  const values = {
    amenityKeys: formData.getAll("amenityKeys").map(String),
    featuredAmenityKeys: formData.getAll("featuredAmenityKeys").map(String),
  };

  await requireRoom(session, roomId, deps);

  const parsed = amenitiesSchema.safeParse(values);
  if (!parsed.success) return { values, errors: fieldErrors(parsed.error), success: false };
  const d = parsed.data;

  await deps.transaction(async (tx) => {
    await tx.query(
      `UPDATE rooms SET amenity_keys = $1::text[], featured_amenity_keys = $2::text[], updated_at = NOW()
       WHERE id = $3`,
      [d.amenityKeys, d.featuredAmenityKeys, roomId],
    );
    await tx.query(`DELETE FROM room_amenities WHERE room_id = $1`, [roomId]);
    await tx.query(
      `INSERT INTO room_amenities (room_id, amenity_id)
       SELECT $1, a.id FROM amenities a WHERE a.label = ANY($2::text[])
       ON CONFLICT DO NOTHING`,
      [roomId, catalogLabelsFor(d.featuredAmenityKeys)],
    );
  });

  await deps.purge({ roomId });
  return { values, errors: null, success: true };
}

// ─────────────────────────────────────────────
// Rate plans
// ─────────────────────────────────────────────

interface PlanRow {
  id: string;
  room_id: string;
  name: string;
  is_active: boolean;
  is_refundable: boolean;
  bar_cents: number;
  includes_breakfast: boolean;
  includes_lunch: boolean;
  includes_dinner: boolean;
  priced: boolean;
  room_published: boolean;
}

/** The plan, or null with why: `reason` is set when the plan is on another hotel than the current one. */
async function requirePlan(
  session: SessionLike,
  ratePlanId: string,
  deps: MutationDeps,
): Promise<{ plan: PlanRow | null; reason?: "property-switched" }> {
  const access = await ownsRatePlan(session, ratePlanId, deps);
  if (access !== "ok") return { plan: null, ...switchedReason(access) };
  const plan = await deps.queryOne<PlanRow>(
    `SELECT rp.id, rp.room_id, rp.name, rp.is_active, rp.is_refundable, rp.bar_cents::float8 AS bar_cents,
            rp.includes_breakfast, rp.includes_lunch, rp.includes_dinner,
            (rp.bar_cents > 0) AS priced, r.is_active AS room_published
     FROM rate_plans rp JOIN rooms r ON r.id = rp.room_id
     WHERE rp.id = $1 AND rp.archived_at IS NULL AND r.archived_at IS NULL`,
    [ratePlanId],
  );
  return { plan };
}

/** Other active rates on the same room, excluding this one. */
async function otherActiveRates(plan: PlanRow, deps: Pick<MutationDeps, "queryOne">) {
  const row = await deps.queryOne<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM rate_plans
     WHERE room_id = $1 AND id <> $2 AND is_active AND archived_at IS NULL`,
    [plan.room_id, plan.id],
  );
  return row?.n ?? 0;
}

/** The room's rates as the Non-refundable check sees them. */
async function roomRates(roomId: string, deps: Pick<MutationDeps, "query">): Promise<GuardRate[]> {
  const rows = await deps.query<GuardRow>(
    `SELECT ${GUARD_COLUMNS} FROM rate_plans WHERE room_id = $1 AND archived_at IS NULL`,
    [roomId],
  );
  return rows.map(guardRate);
}

/**
 * Annex B B.4: what to warn about before `plan` changes to `next`. Asked only
 * when the host hasn't confirmed yet; a confirmed save skips it, because the
 * host has already seen these same warnings.
 */
async function nonRefundableCheck(
  plan: PlanRow,
  next: Partial<Omit<GuardRate, "id" | "barCents">>,
  deps: MutationDeps,
): Promise<NonRefundableWarning[]> {
  return nonRefundableWarnings(await roomRates(plan.room_id, deps), { ...guardRate(plan), ...next });
}

function nonRefundableResult(warnings: NonRefundableWarning[]) {
  return {
    ok: false as const,
    code: "non_refundable" as const,
    error: nonRefundableWarningText(warnings[0]),
    warnings,
  };
}

const UNPRICED_MESSAGE =
  "This rate has no price yet. Set its base rate in R&A, then switch it on.";
const LAST_ACTIVE_MESSAGE =
  "This is the only active rate on a published room. Unpublish the room first, or switch on another rate.";

/**
 * The two rules on a rate's status, in one place so the Sheet and the inline
 * switch cannot drift: a rate goes on sale only once R&A has priced it (guest
 * search reads `bar_cents` as the nightly price, so an unpriced rate would sell at
 * zero), and a published room never loses its last active rate.
 *
 * The Non-refundable comparison is not a rule here: it warns, and is asked
 * separately by the saves that can trip it (nonRefundableCheck).
 */
async function statusChangeError(plan: PlanRow, active: boolean, deps: MutationDeps) {
  if (active && !plan.priced) return { code: undefined, error: UNPRICED_MESSAGE };
  if (!active && plan.is_active && plan.room_published && (await otherActiveRates(plan, deps)) === 0) {
    return { code: "last_active_rate" as const, error: LAST_ACTIVE_MESSAGE };
  }
  return null;
}

export type RateValues = {
  ratePlanId: string;
  roomId: string;
  name: string;
  description: string;
  breakfast: boolean;
  lunch: boolean;
  dinner: boolean;
  extras: string[];
  otherInclusion: string;
  minAdvanceDays: string;
  maxAdvanceDays: string;
  refundable: string;
  active: boolean;
  /**
   * "on" / "off": the Sheet's "Feature this rate" switch, sent only when the
   * host changed it, so a Sheet opened before the star moved in the table
   * doesn't move it back. "" leaves the room's featured rate as it is.
   */
  featured: "" | "on" | "off";
};

/**
 * Create (no `ratePlanId`) or update a rate's descriptive terms. No price,
 * stay length or availability is written here — R&A owns those.
 *
 * A new rate is written with `bar_cents = 0` (unpriced, so it cannot be activated
 * until R&A prices it). The host picks refundable (the property's tier) or
 * Non-refundable here. Annex B B.4 is checked on every save of an existing
 * rate: when it leaves a Non-refundable rate at or above its comparable
 * refundable rate, nothing is written and the warnings come back, unless the
 * form carries `confirmNonRefundable` (the host chose "Save anyway").
 */
export async function saveRate(
  session: SessionLike,
  formData: FormData,
  deps: MutationDeps = defaultDeps,
): Promise<RateFormState> {
  const raw = {
    name: str(formData, "name"),
    description: str(formData, "description"),
    breakfast: formData.get("breakfast"),
    lunch: formData.get("lunch"),
    dinner: formData.get("dinner"),
    extras: formData.getAll("extras").map(String),
    otherInclusion: str(formData, "otherInclusion"),
    minAdvanceDays: str(formData, "minAdvanceDays") || "0",
    maxAdvanceDays: str(formData, "maxAdvanceDays") || "none",
    refundable: str(formData, "refundable"),
    active: formData.get("active"),
  };
  const ratePlanId = str(formData, "ratePlanId");
  const roomId = str(formData, "roomId");
  const on = (v: unknown) => v === "on" || v === "true";
  const values: RateValues = {
    ...raw,
    ratePlanId,
    roomId,
    breakfast: on(raw.breakfast),
    lunch: on(raw.lunch),
    dinner: on(raw.dinner),
    active: on(raw.active),
    featured: featuredChoice(formData.get("featured")),
  };

  // Ownership before validation, like every other section: a stranger's
  // request learns nothing, not even which fields would have been wrong.
  let plan: PlanRow | null = null;
  if (ratePlanId) {
    plan = (await requirePlan(session, ratePlanId, deps)).plan;
    if (!plan) throw new NotFoundError();
  } else {
    await requireRoom(session, roomId, deps);
  }

  const parsed = rateSchema.safeParse(raw);
  if (!parsed.success) return { values, errors: fieldErrors(parsed.error), success: false };
  const d = parsed.data;

  if (!plan && d.active) {
    return { values, errors: { active: [UNPRICED_MESSAGE] }, success: false };
  }
  if (plan && d.active !== plan.is_active) {
    const refusal = await statusChangeError(plan, d.active, deps);
    if (refusal) return { values, errors: { active: [refusal.error] }, success: false };
  }
  if (plan && !on(formData.get("confirmNonRefundable"))) {
    const warnings = await nonRefundableCheck(
      plan,
      {
        name: d.name,
        isActive: d.active,
        isRefundable: d.refundable,
        meals: { breakfast: d.breakfast, lunch: d.lunch, dinner: d.dinner },
      },
      deps,
    );
    // Not an error: the form stays as the host left it, and the Sheet asks.
    if (warnings.length > 0) return { values, errors: null, success: false, nonRefundable: warnings };
  }

  const terms = [
    d.name,
    d.description,
    d.breakfast,
    d.lunch,
    d.dinner,
    d.extras,
    d.otherInclusion,
    d.minAdvanceDays,
    d.maxAdvanceDays,
    d.refundable,
    d.active,
  ];

  // The rate and the room's featured rate change together, or not at all.
  await deps.transaction(async (tx) => {
    let id = plan?.id ?? null;
    if (plan) {
      await tx.query(
        `UPDATE rate_plans
         SET name = $1, description = $2, includes_breakfast = $3, includes_lunch = $4,
             includes_dinner = $5, extras = $6::text[], other_inclusion = $7,
             min_advance_booking = $8, max_advance_booking = $9, is_refundable = $10,
             is_active = $11, updated_at = NOW()
         WHERE id = $12`,
        [...terms, plan.id],
      );
    } else {
      const created = await tx.queryOne<{ id: string }>(
        `INSERT INTO rate_plans
           (room_id, name, description, includes_breakfast, includes_lunch, includes_dinner,
            extras, other_inclusion, min_advance_booking, max_advance_booking,
            is_refundable, is_active, bar_cents, currency, sort_order)
         SELECT $12, $1, $2, $3, $4, $5, $6::text[], $7, $8, $9, $10, $11,
                0,
                -- The property's currency, as its other rates state it.
                COALESCE((SELECT rp.currency FROM rate_plans rp
                          JOIN rooms r ON r.id = rp.room_id
                          WHERE r.property_id = (SELECT property_id FROM rooms WHERE id = $12)
                          ORDER BY rp.created_at LIMIT 1), 'EUR'),
                (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM rate_plans WHERE room_id = $12)
         RETURNING id`,
        [...terms, roomId],
      );
      id = created?.id ?? null;
    }
    if (id && values.featured) await writeFeatured(tx, plan?.room_id ?? roomId, id, values.featured === "on");
  });

  await deps.purge({ roomId: plan?.room_id ?? roomId });
  return { values, errors: null, success: true };
}

/**
 * The inline Status switch in the rate table. Same rules as the Sheet,
 * including the Non-refundable warning: `confirmed` is the host's "Save
 * anyway" after seeing it.
 */
export async function setRateActive(
  session: SessionLike,
  ratePlanId: string,
  active: boolean,
  deps: MutationDeps = defaultDeps,
  { confirmed = false }: { confirmed?: boolean } = {},
): Promise<Result> {
  const { plan, reason } = await requirePlan(session, ratePlanId, deps);
  if (!plan) return { ok: false, error: "Rate not found", ...(reason ? { reason } : {}) };
  if (plan.is_active === active) return { ok: true };

  const refusal = await statusChangeError(plan, active, deps);
  if (refusal) return { ok: false, ...refusal };
  if (!confirmed) {
    const warnings = await nonRefundableCheck(plan, { isActive: active }, deps);
    if (warnings.length > 0) return nonRefundableResult(warnings);
  }

  await deps.query(`UPDATE rate_plans SET is_active = $1, updated_at = NOW() WHERE id = $2`, [
    active,
    plan.id,
  ]);
  await deps.purge({ roomId: plan.room_id });
  return { ok: true };
}

/**
 * Copies the rate's own row — terms and its base rate — but not the per-date
 * prices, modifiers or restrictions R&A keeps in other tables. Created
 * inactive, so the host reviews it before it sells. Never featured: the star
 * is on the room, so a copy can't quietly take the top of the hotel page.
 */
export async function duplicateRate(
  session: SessionLike,
  ratePlanId: string,
  deps: MutationDeps = defaultDeps,
): Promise<Result<{ ratePlanId: string }>> {
  const { plan, reason } = await requirePlan(session, ratePlanId, deps);
  if (!plan) return { ok: false, error: "Rate not found", ...(reason ? { reason } : {}) };

  const row = await deps.queryOne<{ id: string; name: string }>(
    `INSERT INTO rate_plans
       (room_id, name, description, includes_breakfast, includes_lunch, includes_dinner,
        extras, other_inclusion, min_advance_booking, max_advance_booking,
        bar_cents, currency, is_refundable, booking_fee_rate, min_stay, max_stay,
        is_active, sort_order)
     SELECT room_id, $2, description, includes_breakfast, includes_lunch, includes_dinner,
            extras, other_inclusion, min_advance_booking, max_advance_booking,
            bar_cents, currency, is_refundable, booking_fee_rate, min_stay, max_stay,
            false,
            (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM rate_plans WHERE room_id = src.room_id)
     FROM rate_plans src
     WHERE src.id = $1
     RETURNING id, name`,
    [plan.id, await copiedName(plan.id, deps)],
  );
  return { ok: true, ratePlanId: row!.id };
}

async function copiedName(ratePlanId: string, deps: Pick<MutationDeps, "queryOne">) {
  const src = await deps.queryOne<{ name: string }>(`SELECT name FROM rate_plans WHERE id = $1`, [
    ratePlanId,
  ]);
  return copyName(src?.name ?? "Rate", LIMITS.rateName.max);
}

/**
 * Archive, never delete: reservations reference rate plans. Refused while a
 * booking still holds the rate (the host is offered Deactivate, which stops
 * new sales), and refused for a published room's last active rate.
 */
export async function archiveRate(
  session: SessionLike,
  ratePlanId: string,
  deps: MutationDeps = defaultDeps,
): Promise<Result> {
  const { plan, reason } = await requirePlan(session, ratePlanId, deps);
  if (!plan) return { ok: false, error: "Rate not found", ...(reason ? { reason } : {}) };

  const upcoming = await deps.queryOne<{ n: number }>(
    `SELECT COUNT(DISTINCT b.id)::int AS n
     FROM reservations res
     JOIN bookings b   ON b.id = res.booking_id
     JOIN rooms r      ON r.id = res.room_id
     JOIN properties p ON p.id = r.property_id
     WHERE res.rate_plan_id = $1
       AND b.status::text IN ${HOLDING_STATUSES}
       AND res.cancelled_at IS NULL
       AND b.check_out_date > ${PROPERTY_TODAY}`,
    [plan.id],
  );
  const n = upcoming?.n ?? 0;
  if (n > 0) {
    return {
      ok: false,
      code: "future_bookings",
      error: `This rate has ${n} upcoming booking${n === 1 ? "" : "s"}, so it cannot be archived. Switch it off instead to stop new bookings.`,
    };
  }

  // No Non-refundable check: taking a rate away can only leave a dearer
  // comparable rate, or none, so it never puts a Non-refundable rate out of line.
  const refusal = await statusChangeError(plan, false, deps);
  if (refusal) return { ok: false, ...refusal };

  // An archived rate is never featured: the star goes with it, in the same
  // transaction, so the hotel page never looks for a rate that is gone.
  await deps.transaction(async (tx) => {
    await tx.query(
      `UPDATE rate_plans SET archived_at = NOW(), is_active = false, updated_at = NOW() WHERE id = $1`,
      [plan.id],
    );
    await tx.query(
      `UPDATE rooms SET featured_rate_plan_id = NULL, updated_at = NOW()
       WHERE id = $1 AND featured_rate_plan_id = $2`,
      [plan.room_id, plan.id],
    );
  });
  await deps.purge({ roomId: plan.room_id });
  return { ok: true };
}

// ─────────────────────────────────────────────
// Featured rate
// ─────────────────────────────────────────────

function featuredChoice(v: FormDataEntryValue | null): RateValues["featured"] {
  return v === "on" || v === "off" ? v : "";
}

/**
 * Feature `ratePlanId` on its room, or stop featuring it. Featuring moves the
 * star: one rate per room, so the one featured before is no longer. Stopping
 * clears it only if this rate still holds it.
 */
async function writeFeatured(tx: Pick<Tx, "query">, roomId: string, ratePlanId: string, featured: boolean) {
  if (featured) {
    await tx.query(`UPDATE rooms SET featured_rate_plan_id = $1, updated_at = NOW() WHERE id = $2`, [ratePlanId, roomId]);
  } else {
    await tx.query(
      `UPDATE rooms SET featured_rate_plan_id = NULL, updated_at = NOW()
       WHERE id = $1 AND featured_rate_plan_id = $2`,
      [roomId, ratePlanId],
    );
  }
}

/**
 * The star in the rate table: feature `ratePlanId` on the room (0074), moving
 * the star from whichever rate had it, or, with null, feature none.
 *
 * Both ids are the client's, so both are checked: the room and the rate
 * through @openbookings/authz pinned to the current hotel, like every write
 * here, and the rate must be a live rate of that room. A rate of another
 * room, even of the same hotel, reads like one that does not exist. A
 * switched-off rate may keep or take the star: the hotel page shows it once
 * it is on sale.
 */
export async function setFeaturedRate(
  session: SessionLike,
  roomId: string,
  ratePlanId: string | null,
  deps: MutationDeps = defaultDeps,
): Promise<Result> {
  const access = await ownsRoom(session, roomId, deps);
  if (access !== "ok") return { ok: false, error: "Room type not found", ...switchedReason(access) };
  if (ratePlanId !== null) {
    const { plan, reason } = await requirePlan(session, ratePlanId, deps);
    if (!plan || plan.room_id !== roomId) return { ok: false, error: "Rate not found", ...(reason ? { reason } : {}) };
  }

  // Archived rooms are read-only, as everywhere in this editor.
  const room = await deps.queryOne<{ id: string }>(
    `UPDATE rooms SET featured_rate_plan_id = $1, updated_at = NOW()
     WHERE id = $2 AND archived_at IS NULL
     RETURNING id`,
    [ratePlanId, roomId],
  );
  if (!room) return { ok: false, error: "Room type not found" };
  await deps.purge({ roomId });
  return { ok: true };
}
