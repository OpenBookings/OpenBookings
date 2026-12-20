"use server";

import { revalidatePath } from "next/cache";
import { purgePropertyPage } from "@/lib/purge-property-page";
import { z } from "zod";
import { query, withTransaction } from "@openbookings/db";
import {
  RATES_TAX_INCLUSIVE_DOC_ID,
  ratePlanRatesConfirmed,
  roomRatesConfirmed,
  userCanConfirmRates,
  userOwnsProperty,
  userOwnsRatePlan,
  userOwnsRoom,
} from "@openbookings/authz";
import { headers } from "next/headers";
import {
  RATES_CONFIRMATION_MESSAGE,
  RATES_CONFIRMATION_REQUIRED,
  pricedRatePlanIds,
} from "./rates-confirmation";
import { VERSION_SQL } from "./ari-query";
import { clearDates } from "./clear-dates";
import {
  recordFirstPrice,
  saveBasePrice,
  saveDatePrices,
  type PriceRefusal,
} from "./price-changes";
import type { BigPriceChange, LowestPriceLift } from "./price-change-rules";
import { dateRange, isoDate, MAX_RANGE_DAYS } from "./date-range";
import { groupConsecutiveDates } from "./runs";
import { changeDates, MAX_PUBLISH_WINDOWS, uncoveredDate } from "./publish-windows";
import { BASE_RATE_ABOVE_ZERO, NIGHT_PRICE_ABOVE_ZERO } from "./price-floor";
import { getServerSession } from "@/lib/auth";
import { clientIpOrNull } from "@/lib/client-ip";
import { euroCents } from "@/lib/euro-input";
import {
  currentPropertyPin,
  pinnedAccess,
  switchedReason,
  type PinnedAccess,
  type PropertyPin,
} from "@/lib/current-property";
import {
  GUARD_COLUMNS,
  guardRate,
  nonRefundableWarnings,
  nonRefundableWarningText,
  type GuardRate,
  type GuardRow,
  type NonRefundableWarning,
} from "../../rooms/_lib/refundable-guard";
import { MANAGED_BY_APP, MANAGED_BY_APP_MESSAGE, managedBy } from "@/lib/apps/managed";

/**
 * Bulk mutations behind the ARI toolbar modals. Every one of them writes a
 * date range, never a single cell — that is what hosts actually do, and it
 * keeps the grid free of a second editing surface.
 *
 * Ownership goes through @openbookings/authz on every call. The client passes
 * ids, so they are untrusted until checked; a failed check returns the same
 * generic error as a bad payload rather than confirming the id exists. Every
 * check is pinned to the current hotel: a stale tab still showing another
 * hotel is refused with `reason: "property-switched"`.
 */

const ROUTE = "/dashboard/listings/rates-availability";

export type ActionResult =
  | { ok: true; affected: number }
  | {
      ok: false;
      error: string;
      code?: typeof RATES_CONFIRMATION_REQUIRED | "non_refundable" | typeof MANAGED_BY_APP | PriceRefusal["code"];
      /**
       * Nothing was written, because the price leaves these Non-refundable
       * rates at or above their comparable refundable rate. The same call with
       * `confirmed: true` saves it. With `code: "non_refundable"`, or beside
       * `changes` when the price also moves a lot.
       */
      warnings?: NonRefundableWarning[];
      /** With `code: "price_change"`: what moves a lot. The same call with `confirmKey` saves it. */
      changes?: BigPriceChange[];
      /** With `code: "lifts"`: what a new lowest price raises. The same call with `confirmKey` saves it. */
      lifts?: LowestPriceLift[];
      confirmKey?: string;
      /** The target is on another hotel than the current one (a stale tab). */
      reason?: "property-switched";
    };

type Refused = Extract<ActionResult, { ok: false }>;

/** Leaves a transaction without saving anything, with the answer for the host. */
class NotSaved extends Error {
  readonly result: Refused;
  constructor(result: Refused) {
    super(result.error);
    this.result = result;
  }
}

async function requireSession() {
  const session = await getServerSession();
  if (!session) throw new Error("Not signed in");
  return session;
}

function failed(message: string, access?: PinnedAccess): ActionResult {
  return { ok: false, error: message, ...(access ? switchedReason(access) : {}) };
}

/**
 * Annex B B.4: the warnings a price change on `roomId` would raise, with
 * `next` the plan as it would be. A warning, never a refusal: the host is
 * asked, and the same call with `confirmed` saves it.
 */
async function nonRefundableCheck(
  roomId: string,
  next: GuardRate,
  db?: Client,
): Promise<(Refused & { warnings: NonRefundableWarning[] }) | null> {
  const text = `SELECT ${GUARD_COLUMNS} FROM rate_plans WHERE room_id = $1 AND archived_at IS NULL`;
  const siblings = db ? ((await db.query(text, [roomId])).rows as GuardRow[]) : await query<GuardRow>(text, [roomId]);
  const warnings = nonRefundableWarnings(siblings.map(guardRate), next);
  if (warnings.length === 0) return null;
  return { ok: false, code: "non_refundable", error: nonRefundableWarningText(warnings[0]), warnings };
}

/** An authz check pinned to the current hotel. */
async function pinned(check: (pin: Partial<PropertyPin>) => Promise<boolean>): Promise<PinnedAccess> {
  return pinnedAccess(await currentPropertyPin(), check);
}

/**
 * Refusal for a hotel whose rates and availability a connected app manages.
 * Called after the ownership check, so the target is on the current hotel
 * (every check is pinned to it) and a stranger learns nothing.
 */
async function managedRefusal(): Promise<ActionResult | null> {
  const { currentPropertyId } = await currentPropertyPin();
  if (!(await managedBy(currentPropertyId))) return null;
  return { ok: false, error: MANAGED_BY_APP_MESSAGE, code: MANAGED_BY_APP };
}

// ─────────────────────────────────────────────
// Edit availability
// ─────────────────────────────────────────────

const availabilitySchema = dateRange.and(
  z.object({
    roomId: z.string().uuid(),
    /** Explicit availability. Null clears the override, restoring the computed baseline. */
    availableOverride: z.number().int().min(0).nullable(),
    /** Units withheld for maintenance or owner use. */
    blockedRooms: z.number().int().min(0),
    /** Per-date capacity override. Null inherits rooms.total_units. */
    totalRooms: z.number().int().min(0).nullable(),
    note: z.string().max(500).nullable(),
  }),
);

export type AvailabilityInput = z.infer<typeof availabilitySchema>;

/**
 * Upsert one room_inventory row per date in the range.
 *
 * The table is sparse by design, so this writes rows that may not exist yet —
 * generate_series supplies the dates and ON CONFLICT handles the ones that do.
 * Clearing the override (null) leaves the row in place: blocked_rooms and the
 * note are still worth keeping, and the computed baseline takes over.
 */
export async function setAvailability(
  input: AvailabilityInput,
): Promise<ActionResult> {
  const parsed = availabilitySchema.safeParse(input);
  if (!parsed.success) return failed(parsed.error.issues[0].message);
  const data = parsed.data;

  const session = await requireSession();
  const access = await pinned((pin) => userOwnsRoom(session, data.roomId, pin));
  if (access !== "ok") return failed("Room type not found", access);
  const managed = await managedRefusal();
  if (managed) return managed;

  const rows = await query<{ id: string }>(
    `INSERT INTO room_inventory
       (room_id, date, total_rooms, blocked_rooms, available_override, note, updated_by, updated_at)
     SELECT $1, d::date, $4, $5, $6, $7, $8, now()
     FROM generate_series($2::date, $3::date, INTERVAL '1 day') AS d
     ON CONFLICT (room_id, date) DO UPDATE SET
       total_rooms        = EXCLUDED.total_rooms,
       blocked_rooms      = EXCLUDED.blocked_rooms,
       available_override = EXCLUDED.available_override,
       note               = EXCLUDED.note,
       updated_by         = EXCLUDED.updated_by,
       updated_at         = now()
     RETURNING id`,
    [
      data.roomId,
      data.startDate,
      data.endDate,
      data.totalRooms,
      data.blockedRooms,
      data.availableOverride,
      data.note,
      session.user.id,
    ],
  );

  revalidatePath(ROUTE);
  return { ok: true, affected: rows.length };
}

// ─────────────────────────────────────────────
// Edit restrictions
// ─────────────────────────────────────────────

const restrictionSchema = dateRange
  .and(
    z.object({
      ratePlanId: z.string().uuid(),
      isClosed: z.boolean(),
      minStay: z.number().int().min(1).nullable(),
      maxStay: z.number().int().min(1).nullable(),
      closedToArrival: z.boolean(),
      closedToDeparture: z.boolean(),
      note: z.string().max(500).nullable(),
    }),
  )
  .refine(
    (v) =>
      v.isClosed ||
      v.closedToArrival ||
      v.closedToDeparture ||
      v.minStay !== null ||
      v.maxStay !== null,
    { message: "Set at least one restriction, or close the rate plan" },
  )
  .refine((v) => v.maxStay === null || v.minStay === null || v.maxStay >= v.minStay, {
    message: "Maximum stay must not be shorter than the minimum",
    path: ["maxStay"],
  });

export type RestrictionInput = z.infer<typeof restrictionSchema>;

/**
 * Write one restriction row covering the range.
 *
 * A closure and a stay rule are stored as separate rows even when set in the
 * same submission: the grid reads them through independent LATERALs so a date
 * can be both closed and min-stay-constrained without either fact being lost,
 * and reopening should not silently drop the stay rule.
 */
export async function setRestriction(
  input: RestrictionInput,
): Promise<ActionResult> {
  const parsed = restrictionSchema.safeParse(input);
  if (!parsed.success) return failed(parsed.error.issues[0].message);
  const data = parsed.data;

  const session = await requireSession();
  const access = await pinned((pin) => userOwnsRatePlan(session, data.ratePlanId, pin));
  if (access !== "ok") return failed("Rate plan not found", access);
  const managed = await managedRefusal();
  if (managed) return managed;

  const hasStayRule =
    data.minStay !== null ||
    data.maxStay !== null ||
    data.closedToArrival ||
    data.closedToDeparture;

  const affected = await withTransaction(async (client) => {
    let written = 0;
    if (data.isClosed) {
      const { rows } = await client.query(
        `INSERT INTO rate_plan_restrictions
           (rate_plan_id, start_date, end_date, is_closed, note, created_by)
         VALUES ($1, $2, $3, TRUE, $4, $5)
         RETURNING id`,
        [data.ratePlanId, data.startDate, data.endDate, data.note, session.user.id],
      );
      written += rows.length;
    }

    if (hasStayRule) {
      // A new stay rule replaces the one these dates had.
      await clearDates(client, "stayRule", data.ratePlanId, data.startDate, data.endDate);
      const { rows } = await client.query(
        `INSERT INTO rate_plan_restrictions
           (rate_plan_id, start_date, end_date, is_closed,
            min_stay, max_stay, closed_to_arrival, closed_to_departure, note, created_by)
         VALUES ($1, $2, $3, FALSE, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [
          data.ratePlanId,
          data.startDate,
          data.endDate,
          data.minStay,
          data.maxStay,
          data.closedToArrival,
          data.closedToDeparture,
          data.note,
          session.user.id,
        ],
      );
      written += rows.length;
    }
    return written;
  });

  revalidatePath(ROUTE);
  return { ok: true, affected };
}

const clearSchema = dateRange.and(
  z.object({
    ratePlanId: z.string().uuid(),
    /** "closures" reopens; "restrictions" lifts stay rules; "all" does both. */
    scope: z.enum(["closures", "restrictions", "all"]),
  }),
);

export type ClearRestrictionsInput = z.infer<typeof clearSchema>;

/**
 * Lift the rules on these dates — the "Reopen" path off the detail panel. A
 * rule reaching past the dates stays on its other dates (`clearDates`). Rows are soft-deleted (is_active = false) rather than removed: the
 * panel reports who closed a date and when, and hard deletes would erase that
 * history the moment a host reopened.
 */
export async function clearRestrictions(
  input: ClearRestrictionsInput,
): Promise<ActionResult> {
  const parsed = clearSchema.safeParse(input);
  if (!parsed.success) return failed(parsed.error.issues[0].message);
  const data = parsed.data;

  const session = await requireSession();
  const access = await pinned((pin) => userOwnsRatePlan(session, data.ratePlanId, pin));
  if (access !== "ok") return failed("Rate plan not found", access);
  const managed = await managedRefusal();
  if (managed) return managed;

  const affected = await withTransaction(async (client) => {
    let cleared = 0;
    if (data.scope !== "restrictions") cleared += await clearDates(client, "closure", data.ratePlanId, data.startDate, data.endDate);
    if (data.scope !== "closures") cleared += await clearDates(client, "stayRule", data.ratePlanId, data.startDate, data.endDate);
    return cleared;
  });

  revalidatePath(ROUTE);
  return { ok: true, affected };
}

// ─────────────────────────────────────────────
// Add rate plan
// ─────────────────────────────────────────────

const ratePlanSchema = z
  .object({
    roomId: z.string().uuid(),
    name: z.string().min(1).max(100),
    /** The base rate as typed ("89,50"), stored as cents. Above zero, like `setBaseRate`. */
    bar: euroCents.pipe(z.number().int().min(1, BASE_RATE_ABOVE_ZERO)),
    // EUR only: prices, commission and refunds are all computed in euro cents,
    // and a plan in another currency would be charged and displayed as if it were.
    currency: z.literal("EUR"),
    isRefundable: z.boolean(),
    minStay: z.number().int().min(1),
    maxStay: z.number().int().min(1).nullable(),
    /** The host has seen the Non-refundable warning and chose to save anyway. */
    confirmed: z.boolean().optional(),
  })
  .refine((v) => v.maxStay === null || v.maxStay >= v.minStay, {
    message: "Maximum stay must not be shorter than the minimum",
    path: ["maxStay"],
  });

export type RatePlanInput = z.input<typeof ratePlanSchema>;

export async function createRatePlan(
  input: RatePlanInput,
): Promise<ActionResult> {
  const parsed = ratePlanSchema.safeParse(input);
  if (!parsed.success) return failed(parsed.error.issues[0].message);
  const data = parsed.data;

  const session = await requireSession();
  const access = await pinned((pin) => userOwnsRoom(session, data.roomId, pin));
  if (access !== "ok") return failed("Room type not found", access);
  // Not refused on a managed hotel (R19): rate plans are structure, made here
  // and linked in SiteMinder, which then sends their prices.
  // A rate plan carries a price. No price is stored until the organisation
  // has confirmed, on record, that its rates include tax.
  if (!(await roomRatesConfirmed(data.roomId))) {
    return { ok: false, error: RATES_CONFIRMATION_MESSAGE, code: RATES_CONFIRMATION_REQUIRED };
  }

  // Annex B B.4: a new plan goes on sale at once, with no meals (the Rooms
  // editor adds those). A Non-refundable one should cost less than the
  // cheapest refundable plan on the room; a refundable one should not undercut
  // a Non-refundable plan already selling. Asked, not refused.
  if (!data.confirmed) {
    const warning = await nonRefundableCheck(data.roomId, {
      id: "new",
      name: data.name,
      isActive: true,
      isRefundable: data.isRefundable,
      barCents: data.bar,
      meals: { breakfast: false, lunch: false, dinner: false },
    });
    if (warning) return warning;
  }

  const { currentPropertyId } = await currentPropertyPin();
  const managed = (await managedBy(currentPropertyId)) !== null;
  try {
    await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO rate_plans
           (room_id, name, bar_cents, currency, is_refundable, min_stay, max_stay)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id`,
        [
          data.roomId,
          data.name,
          data.bar,
          data.currency.toUpperCase(),
          data.isRefundable,
          data.minStay,
          data.maxStay,
        ],
      );
      const { id } = rows[0] as { id: string };
      const first = await recordFirstPrice(client, { ratePlanId: id, userId: session.user.id, managed });
      if (!first.ok) throw new NotSaved(first);
    });
  } catch (error) {
    if (error instanceof NotSaved) return error.result;
    throw error;
  }

  revalidatePath(ROUTE);
  // rate_plans.bar_cents is on the public listing page; the per-date ARI tables are
  // not, which is why setAvailability, setRestriction, clearRestrictions and
  // publishAriChanges deliberately do not purge. Nor do closeRoomType and
  // reopenRoomType: room_closures is not queried by that page either. When the
  // listing page starts showing live availability, this is the comment that
  // says what has to change.
  await purgePropertyPage({ roomId: data.roomId });
  return { ok: true, affected: 1 };
}

// ─────────────────────────────────────────────
// Base rate
// ─────────────────────────────────────────────

const baseRateSchema = z.object({
  ratePlanId: z.string().uuid(),
  // Above zero: a zero base rate is how a rate created in the Rooms editor
  // says "not priced yet", and the editor refuses to put one on sale.
  /** As typed ("89,50"), stored as cents. */
  bar: euroCents.pipe(z.number().int().min(1, BASE_RATE_ABOVE_ZERO)),
  /** The host has seen the Non-refundable warning and chose to save anyway. */
  confirmed: z.boolean().optional(),
  /** The host said yes to this big price change: the key the question came with. */
  confirmKey: z.string().max(64).optional(),
});

export type BaseRateInput = z.input<typeof baseRateSchema>;

/**
 * Set a rate plan's standing nightly price — the figure every date falls back
 * to when no override covers it. Until this existed a plan's base rate could
 * only be set once, when R&A created it; a rate added in the Rooms editor
 * starts at zero and is priced here before it can be switched on.
 */
export async function setBaseRate(input: BaseRateInput): Promise<ActionResult> {
  const parsed = baseRateSchema.safeParse(input);
  if (!parsed.success) return failed(parsed.error.issues[0].message);
  const data = parsed.data;

  const session = await requireSession();
  const access = await pinned((pin) => userOwnsRatePlan(session, data.ratePlanId, pin));
  if (access !== "ok") return failed("Rate plan not found", access);
  const managed = await managedRefusal();
  if (managed) return managed;
  // Same gate as createRatePlan: no price is stored until the organisation
  // has confirmed, on record, that its rates include tax.
  if (!(await ratePlanRatesConfirmed(data.ratePlanId))) {
    return { ok: false, error: RATES_CONFIRMATION_MESSAGE, code: RATES_CONFIRMATION_REQUIRED };
  }

  let roomId: string | undefined;
  let affected = 0;
  try {
    await withTransaction(async (client) => {
      const saved = await saveBasePrice(client, {
        ratePlanId: data.ratePlanId,
        cents: data.bar,
        userId: session.user.id,
        confirmKey: data.confirmKey,
      });
      if (!saved.ok && saved.code !== "price_change") throw new NotSaved(saved);

      const { rows } = await client.query(
        `SELECT room_id, ${GUARD_COLUMNS} FROM rate_plans WHERE id = $1 AND archived_at IS NULL`,
        [data.ratePlanId],
      );
      const plan = rows[0] as GuardRow & { room_id: string };
      // Annex B B.4, both ways: a Non-refundable plan priced at or above its
      // comparable refundable plan, or a refundable plan lowered to or under a
      // Non-refundable one beside it. Asked, not refused, and in the same
      // question as a price that moves a lot.
      const warning = data.confirmed
        ? null
        : await nonRefundableCheck(plan.room_id, { ...guardRate(plan), barCents: data.bar }, client);
      if (!saved.ok) throw new NotSaved({ ...saved, ...(warning ? { warnings: warning.warnings } : {}) });
      if (warning) throw new NotSaved(warning);
      roomId = plan.room_id;
      affected = saved.affected;
    });
  } catch (error) {
    if (error instanceof NotSaved) return error.result;
    throw error;
  }

  revalidatePath(ROUTE);
  // The Rooms editor reads "is this priced" to decide whether a rate can be
  // switched on.
  revalidatePath("/dashboard/listings/rooms", "layout");
  // rate_plans.bar_cents is on the public listing page, as for createRatePlan.
  if (roomId) await purgePropertyPage({ roomId });
  return { ok: true, affected };
}

// ─────────────────────────────────────────────
// Inclusive-rates confirmation
// ─────────────────────────────────────────────

/**
 * Record that this property's organisation enters tax-inclusive rates.
 *
 * It speaks for the whole organisation, so only an owner or admin may do it.
 * Stored in org_consent beside the accepted Host Agreement, with who
 * confirmed and from where, because it is the basis on which guests are told
 * the price includes tax.
 *
 * Idempotent: a second confirmation (a double click, a second admin) writes
 * nothing.
 */
export async function confirmInclusiveRates(propertyId: string): Promise<ActionResult> {
  const parsed = z.string().uuid().safeParse(propertyId);
  if (!parsed.success) return failed("Property not found");

  const session = await requireSession();
  const access = await pinned((pin) => userOwnsProperty(session, parsed.data, pin));
  if (access !== "ok") return failed("Property not found", access);
  if (!(await userCanConfirmRates(session, parsed.data))) {
    return failed("Only an owner or admin of your organisation can confirm this.");
  }

  const hdrs = await headers();
  const ip = clientIpOrNull(hdrs);
  const user = session.user as { id: string; name?: string | null; email?: string | null };

  const signer = user.name?.trim() || user.email || user.id;

  const affected = await withTransaction(async (client) => {
    const org = await client.query<{ organization_id: string }>(
      `SELECT organization_id FROM properties WHERE id = $1 AND organization_id IS NOT NULL`,
      [parsed.data],
    );
    const organizationId = org.rows[0]?.organization_id;
    if (!organizationId) return 0;

    // org_consent has no unique key on (organisation, document). Serialise
    // confirmations for this organisation so two admins confirming at once
    // leave one legal record, not two.
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `${organizationId}:${RATES_TAX_INCLUSIVE_DOC_ID}`,
    ]);

    const inserted = await client.query(
      `INSERT INTO org_consent
         (organization_id, doc_id, signed_by_user_id, signer_full_name, signer_ip, signed_at)
       SELECT $1, $2, $3, $4, $5, now()
       WHERE NOT EXISTS (
         SELECT 1 FROM org_consent WHERE organization_id = $1 AND doc_id = $2
       )
       RETURNING id`,
      [organizationId, RATES_TAX_INCLUSIVE_DOC_ID, user.id, signer, ip],
    );
    if (inserted.rowCount) {
      await client.query(
        `INSERT INTO audit_log (action, actor_user_id, organization_id, ip, detail)
         VALUES ('rates.inclusive-confirmed', $1, $2, $3, $4)`,
        [user.id, organizationId, ip, JSON.stringify({ docId: RATES_TAX_INCLUSIVE_DOC_ID })],
      );
    }
    return inserted.rowCount ?? 0;
  });

  revalidatePath(ROUTE);
  // The public listing says whether its prices include tax; that just changed.
  await purgePropertyPage({ propertyId: parsed.data });
  return { ok: true, affected };
}

// ─────────────────────────────────────────────
// Room-type closures
// ─────────────────────────────────────────────

const roomClosureSchema = dateRange.and(
  z.object({
    roomId: z.string().uuid(),
    note: z.string().max(500).nullable(),
  }),
);

export type RoomClosureInput = z.infer<typeof roomClosureSchema>;

/**
 * Close a whole room type for a range.
 *
 * Deliberately not "close every rate plan on it": that loses the fact that it
 * was one decision, reports the reason once per plan, and leaves the next plan
 * anyone adds to the room quietly open on dates the room is shut.
 */
export async function closeRoomType(
  input: RoomClosureInput,
): Promise<ActionResult> {
  const parsed = roomClosureSchema.safeParse(input);
  if (!parsed.success) return failed(parsed.error.issues[0].message);
  const data = parsed.data;

  const session = await requireSession();
  const access = await pinned((pin) => userOwnsRoom(session, data.roomId, pin));
  if (access !== "ok") return failed("Room type not found", access);
  const managed = await managedRefusal();
  if (managed) return managed;

  const rows = await query<{ id: string }>(
    `INSERT INTO room_closures (room_id, start_date, end_date, note, created_by)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [data.roomId, data.startDate, data.endDate, data.note, session.user.id],
  );

  revalidatePath(ROUTE);
  return { ok: true, affected: rows.length };
}

const reopenRoomSchema = dateRange.and(
  z.object({ roomId: z.string().uuid() }),
);

export type ReopenRoomInput = z.infer<typeof reopenRoomSchema>;

/**
 * Reopen a room type. Soft-deletes, like `clearRestrictions` — the panel still
 * has to be able to say who closed the dates and when after they reopen.
 */
export async function reopenRoomType(
  input: ReopenRoomInput,
): Promise<ActionResult> {
  const parsed = reopenRoomSchema.safeParse(input);
  if (!parsed.success) return failed(parsed.error.issues[0].message);
  const data = parsed.data;

  const session = await requireSession();
  const access = await pinned((pin) => userOwnsRoom(session, data.roomId, pin));
  if (access !== "ok") return failed("Room type not found", access);
  const managed = await managedRefusal();
  if (managed) return managed;

  const affected = await withTransaction((client) =>
    clearDates(client, "roomClosure", data.roomId, data.startDate, data.endDate),
  );

  revalidatePath(ROUTE);
  return { ok: true, affected };
}

// ─────────────────────────────────────────────
// Publish — staged edits, applied as one unit
// ─────────────────────────────────────────────

const dates = z.array(isoDate).min(1).max(MAX_RANGE_DAYS);

/**
 * One staged edit. The grid stages per cell; each change carries the set of
 * dates it covers, and publishing folds them into the ranges these tables
 * actually store.
 */
const ariChangeSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("price"),
    ratePlanId: z.string().uuid(),
    dates,
    /**
     * The nightly price as text ("120.25"), stored as cents. Null clears the
     * override and lets the plan's BAR show through again. Above zero, like
     * the base rate: a free night is never what a host meant.
     */
    price: euroCents.pipe(z.number().int().min(1, NIGHT_PRICE_ABOVE_ZERO)).nullable(),
    label: z.string().max(100).nullable().default(null),
  }),
  z.object({
    type: z.literal("closure"),
    ratePlanId: z.string().uuid(),
    dates,
    note: z.string().max(500).nullable().default(null),
    /** True reopens the dates instead of closing them. */
    remove: z.boolean().default(false),
  }),
  z.object({
    type: z.literal("restriction"),
    ratePlanId: z.string().uuid(),
    dates,
    minStay: z.number().int().min(1).nullable().default(null),
    maxStay: z.number().int().min(1).nullable().default(null),
    closedToArrival: z.boolean().default(false),
    closedToDeparture: z.boolean().default(false),
    note: z.string().max(500).nullable().default(null),
    remove: z.boolean().default(false),
  }),
  z.object({
    type: z.literal("roomClosure"),
    roomId: z.string().uuid(),
    dates,
    note: z.string().max(500).nullable().default(null),
    remove: z.boolean().default(false),
  }),
  z.object({
    type: z.literal("inventoryBlock"),
    roomId: z.string().uuid(),
    dates,
    /** Units withheld from sale. Zero releases them. */
    blockedRooms: z.number().int().min(0),
    note: z.string().max(500).nullable().default(null),
  }),
]);

export type AriChange = z.infer<typeof ariChangeSchema>;
/** What the client sends: prices still as the text the host typed. */
export type AriChangeInput = z.input<typeof ariChangeSchema>;

const publishWindow = z
  .object({
    /** A window the grid loaded while the host was drafting. */
    from: isoDate,
    to: isoDate,
    /** `AriGridData.version` for exactly that window, as the grid loaded it. */
    version: z.string().min(1).max(64),
  })
  .refine((w) => w.to >= w.from, { message: "End date must not be before the start date" });

const publishSchema = z.object({
  propertyId: z.string().uuid(),
  /**
   * Every window holding a staged date, each with the version the edits were
   * made against. A draft can span weeks the host stepped through, so one
   * visible window's version is not enough: see `publish-windows.ts`.
   */
  windows: z.array(publishWindow).min(1).max(MAX_PUBLISH_WINDOWS),
  changes: z.array(ariChangeSchema).min(1).max(500),
  /** The host said yes to the big price changes in this draft: the key the question came with. */
  confirmKey: z.string().max(64).optional(),
});

export type PublishInput = z.input<typeof publishSchema>;

const STALE_MESSAGE =
  "These dates changed while you were editing. Reload to see the current rates, then publish again.";

export type PublishResult =
  | { ok: true; affected: number; version: string }
  | {
      ok: false;
      error: string;
      stale?: true;
      version?: string;
      code?: typeof RATES_CONFIRMATION_REQUIRED | typeof MANAGED_BY_APP | PriceRefusal["code"];
      /** With `code: "price_change"`: what moves a lot. The same call with `confirmKey` publishes it. */
      changes?: BigPriceChange[];
      confirmKey?: string;
      reason?: "property-switched";
    };

/**
 * Apply a draft in one transaction.
 *
 * Three properties this has to hold, and all three are why it is one function
 * rather than a loop over the single-range actions above:
 *
 * - **Atomic.** A host who closes a week and reprices it has made one
 *   decision. Half of it landing is worse than none of it landing, because the
 *   half that lands is live and sellable.
 * - **Checked per request.** Every id in the payload came from the client.
 *   Ownership is verified inside the transaction, against the same snapshot
 *   the writes use, so a plan cannot change hands between the check and the
 *   write.
 * - **Refused when stale.** The draft was made against a screen. If that
 *   screen has since changed, the host is publishing decisions about data they
 *   never saw.
 */
export async function publishAriChanges(
  input: PublishInput,
): Promise<PublishResult> {
  const parsed = publishSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const data = parsed.data;

  // Every staged date must sit in a window whose version travels with it.
  // One that doesn't was never checked against anything the host saw.
  if (uncoveredDate(data.windows, changeDates(data.changes)) !== null) {
    return {
      ok: false,
      error: STALE_MESSAGE,
      stale: true,
    };
  }

  const session = await requireSession();
  const userId = session.user.id;

  // The draft was made on one hotel's grid; it publishes only while that
  // hotel is still the current one, so a stale tab cannot write after a switch.
  const pin = await currentPropertyPin();
  if (data.propertyId !== pin.currentPropertyId) {
    return {
      ok: false,
      error: "You switched hotel in another tab. Reload to see this hotel's rates.",
      reason: "property-switched",
    };
  }

  if (await managedBy(data.propertyId)) {
    return { ok: false, error: MANAGED_BY_APP_MESSAGE, code: MANAGED_BY_APP };
  }

  try {
    const result = await withTransaction(async (client) => {
      const one = async <T>(text: string, values?: unknown[]): Promise<T | null> => {
        const res = await client.query(text, values);
        return (res.rows[0] ?? null) as T | null;
      };

      // Ownership first, and only once per distinct id: a 200-cell draft on
      // one rate plan should not run 200 identical checks.
      const roomIds = new Set<string>();
      const ratePlanIds = new Set<string>();
      for (const change of data.changes) {
        if ("roomId" in change) roomIds.add(change.roomId);
        else ratePlanIds.add(change.ratePlanId);
      }

      for (const roomId of roomIds) {
        if (!(await userOwnsRoom(session, roomId, { queryOne: one, ...pin }))) {
          throw new PublishError("Room type not found");
        }
      }
      for (const ratePlanId of ratePlanIds) {
        if (!(await userOwnsRatePlan(session, ratePlanId, { queryOne: one, ...pin }))) {
          throw new PublishError("Rate plan not found");
        }
      }

      // The inclusive-rates gate. Only a draft that changes a price is held:
      // a host who has not confirmed yet must still be able to close dates.
      // Refusing here refuses the whole draft, which is the point of one
      // transaction — half a publish is worse than none.
      //
      // Checked per rate plan being priced, never against `data.propertyId`:
      // that id comes from the client and nothing ties it to these plans.
      for (const ratePlanId of pricedRatePlanIds(data.changes)) {
        if (!(await ratePlanRatesConfirmed(ratePlanId, { queryOne: one }))) {
          throw new PublishError(RATES_CONFIRMATION_MESSAGE, { code: RATES_CONFIRMATION_REQUIRED });
        }
      }

      // Read the versions inside the transaction, so nothing can slip in
      // between the check and the writes it is guarding. Every window the
      // draft touches, not only the one on screen.
      for (const window of data.windows) {
        const current = await one<{ version: string }>(VERSION_SQL, [
          userId,
          data.propertyId,
          window.from,
          window.to,
        ]);
        const currentVersion = current?.version ?? "empty";
        if (currentVersion !== window.version) {
          throw new PublishError(STALE_MESSAGE, { stale: true, version: currentVersion });
        }
      }

      // The prices first and together: they are checked, asked about and
      // recorded as one change. Any "no" leaves the whole draft unpublished.
      let affected = 0;
      const prices = data.changes.filter((c) => c.type === "price");
      if (prices.length > 0) {
        const saved = await saveDatePrices(client, { changes: prices, userId, confirmKey: data.confirmKey });
        if (!saved.ok) {
          const { ok: _ok, error, ...detail } = saved;
          throw new PublishError(error, detail);
        }
        affected += saved.affected;
      }
      for (const change of data.changes) {
        if (change.type !== "price") affected += await applyChange(client, change, userId);
      }
      return affected;
    });

    revalidatePath(ROUTE);

    // Re-read outside the transaction: the caller needs the version its next
    // publish will be checked against (the last window: the one on screen).
    const last = data.windows[data.windows.length - 1];
    const after = await query<{ version: string }>(VERSION_SQL, [
      userId,
      data.propertyId,
      last.from,
      last.to,
    ]);

    return { ok: true, affected: result, version: after[0]?.version ?? "empty" };
  } catch (error) {
    if (error instanceof PublishError) {
      return { ok: false, error: error.message, ...error.detail };
    }
    throw error;
  }
}

type PublishRefusal = Omit<Extract<PublishResult, { ok: false }>, "ok" | "error" | "reason">;

/** Carries a refusal out of the transaction without committing it. */
class PublishError extends Error {
  readonly detail: PublishRefusal;
  constructor(message: string, detail: PublishRefusal = {}) {
    super(message);
    this.detail = detail;
  }
}

type Client = Parameters<Parameters<typeof withTransaction>[0]>[0];

async function applyChange(
  client: Client,
  change: Exclude<AriChange, { type: "price" }>,
  userId: string,
): Promise<number> {
  const ranges = groupConsecutiveDates(change.dates);
  let affected = 0;

  for (const { start, end } of ranges) {
    switch (change.type) {
      case "closure": {
        if (change.remove) {
          affected += await clearDates(client, "closure", change.ratePlanId, start, end);
          break;
        }
        const closed = await client.query(
          `INSERT INTO rate_plan_restrictions
             (rate_plan_id, start_date, end_date, is_closed, note, created_by)
           VALUES ($1, $2, $3, TRUE, $4, $5)
           RETURNING id`,
          [change.ratePlanId, start, end, change.note, userId],
        );
        affected += closed.rowCount ?? 0;
        break;
      }

      case "restriction": {
        // Lifting a stay rule and setting another both clear these dates first.
        affected += await clearDates(client, "stayRule", change.ratePlanId, start, end);
        if (change.remove) break;
        const set = await client.query(
          `INSERT INTO rate_plan_restrictions
             (rate_plan_id, start_date, end_date, is_closed,
              min_stay, max_stay, closed_to_arrival, closed_to_departure, note, created_by)
           VALUES ($1, $2, $3, FALSE, $4, $5, $6, $7, $8, $9)
           RETURNING id`,
          [
            change.ratePlanId,
            start,
            end,
            change.minStay,
            change.maxStay,
            change.closedToArrival,
            change.closedToDeparture,
            change.note,
            userId,
          ],
        );
        affected += set.rowCount ?? 0;
        break;
      }

      case "roomClosure": {
        if (change.remove) {
          affected += await clearDates(client, "roomClosure", change.roomId, start, end);
          break;
        }
        const closed = await client.query(
          `INSERT INTO room_closures (room_id, start_date, end_date, note, created_by)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [change.roomId, start, end, change.note, userId],
        );
        affected += closed.rowCount ?? 0;
        break;
      }

      case "inventoryBlock": {
        // room_inventory is sparse and keyed per date, so this is the one
        // change that genuinely writes a row per day.
        const written = await client.query(
          `INSERT INTO room_inventory
             (room_id, date, blocked_rooms, note, updated_by, updated_at)
           SELECT $1, d::date, $4, $5, $6, now()
           FROM generate_series($2::date, $3::date, INTERVAL '1 day') AS d
           ON CONFLICT (room_id, date) DO UPDATE SET
             blocked_rooms = EXCLUDED.blocked_rooms,
             note          = EXCLUDED.note,
             updated_by    = EXCLUDED.updated_by,
             updated_at    = now()
           RETURNING id`,
          [change.roomId, start, end, change.blockedRooms, change.note, userId],
        );
        affected += written.rowCount ?? 0;
        break;
      }
    }
  }

  return affected;
}
