import type { Queryable } from "@openbookings/db";
import { formatCents } from "@openbookings/pricing/money";
import { clearDates } from "./clear-dates";

/**
 * The one way a host's price is saved: checked, asked about when the change is
 * big, written and recorded together, and put back on undo.
 *
 * Every function runs inside the caller's transaction and locks the room
 * first, so two people changing prices on one room take turns and the second
 * is checked against what the first saved. No authorisation here: the caller
 * has checked the rate or room (`undoPriceChange` and `loadPriceHistory` are
 * scoped to the `propertyId` they are given).
 *
 * SiteMinder's prices don't pass through here, and are not in the history.
 */

/** A price moving by more than this, up or down, is asked about before it is saved. */
export const PRICE_CHANGE_CONFIRM_PERCENT = 25;

/** A first price (nothing to compare with) is never a big change. */
export function isBigChange(beforeCents: number, afterCents: number): boolean {
  return beforeCents > 0 && Math.abs(afterCents - beforeCents) * 100 > beforeCents * PRICE_CHANGE_CONFIRM_PERCENT;
}

/** One line of the question: a rate's base price (no dates), or a run of its nights. */
export interface BigPriceChange {
  rateId: string;
  rateName: string;
  roomName: string;
  start: string | null;
  end: string | null;
  beforeCents: number;
  afterCents: number;
}

/** What a new lowest price does to a rate: its base price and how many coming dates it lifts. */
export interface LowestPriceLift {
  rateId: string;
  rateName: string;
  /** The base price that is under the new lowest price, or null when it isn't. */
  baseCents: number | null;
  dates: number;
}

export type PriceRefusal =
  /** Send the same call again with `confirmKey` to save it. */
  | { ok: false; code: "price_change"; error: string; changes: BigPriceChange[]; confirmKey: string }
  | { ok: false; code: "lifts"; error: string; lifts: LowestPriceLift[]; confirmKey: string }
  | { ok: false; code: "below_lowest"; error: string }
  | { ok: false; code: "not_found"; error: string };

/** `changeSetId` is null when the price already was what was sent. */
export type PriceSaved = { ok: true; changeSetId: string | null; affected: number };
export type PriceResult = PriceSaved | PriceRefusal;

export type UndoResult =
  | PriceSaved
  | { ok: false; code: "not_found" | "changed_again" | "below_lowest" | "on_sale"; error: string };

interface PricedRate {
  id: string;
  name: string;
  room_id: string;
  room_name: string;
  property_id: string;
  is_active: boolean;
  bar_cents: number;
  min_price_cents: number | null;
}

interface RecordRow {
  propertyId: string;
  roomId: string;
  ratePlanId: string | null;
  kind: "base" | "dates" | "lowest_price";
  start: string | null;
  end: string | null;
  before: number | null;
  after: number | null;
  beforeLabel: string | null;
  afterLabel: string | null;
}

async function rows<T>(db: Queryable, text: string, values: unknown[]): Promise<T[]> {
  return (await db.query(text, values)).rows as T[];
}

/**
 * The rates with their room, locked by room. In id order, so two saves over
 * the same rooms can't wait on each other. NO KEY: a booking that only points
 * at the room doesn't have to wait.
 */
async function lockRates(db: Queryable, ratePlanIds: string[]): Promise<Map<string, PricedRate>> {
  await db.query(
    `SELECT r.id FROM rooms r
      WHERE r.id IN (SELECT room_id FROM rate_plans WHERE id = ANY($1::uuid[]))
      ORDER BY r.id FOR NO KEY UPDATE`,
    [ratePlanIds],
  );
  const found = await rows<PricedRate>(
    db,
    `SELECT rp.id, rp.name, rp.room_id, r.name AS room_name, r.property_id, rp.is_active,
            rp.bar_cents::float8 AS bar_cents, r.min_price_cents::float8 AS min_price_cents
       FROM rate_plans rp JOIN rooms r ON r.id = rp.room_id
      WHERE rp.id = ANY($1::uuid[]) AND rp.archived_at IS NULL AND r.archived_at IS NULL`,
    [ratePlanIds],
  );
  return new Map(found.map((r) => [r.id, r]));
}

const rateGone = { ok: false, code: "not_found", error: "Rate plan not found" } as const;

function belowLowest(rate: Pick<PricedRate, "room_name" | "min_price_cents">, cents: number) {
  if (rate.min_price_cents === null || cents >= rate.min_price_cents) return null;
  return {
    ok: false,
    code: "below_lowest",
    error: `The lowest price for ${rate.room_name} is ${formatCents(rate.min_price_cents)}. Enter that or more, or change the lowest price first.`,
  } as const;
}

/**
 * What the host said yes to: each rate, its dates, the old price they saw and
 * the new one. When any of those is different by the time they confirm, the
 * key is too, and they are asked again.
 */
function changesKey(changes: BigPriceChange[]): string {
  return changes.map((c) => [c.rateId, c.start ?? "", c.end ?? "", c.beforeCents, c.afterCents].join(":")).join("|");
}

function askAbout(changes: BigPriceChange[], confirmKey: string | undefined): PriceRefusal | null {
  if (changes.length === 0) return null;
  const key = changesKey(changes);
  if (key === confirmKey) return null;
  return {
    ok: false,
    code: "price_change",
    error: `This changes a price by more than ${PRICE_CHANGE_CONFIRM_PERCENT}%. Check it before you save.`,
    changes,
    confirmKey: key,
  };
}

async function record(
  db: Queryable,
  changes: RecordRow[],
  userId: string,
  undoes: string | null = null,
): Promise<string | null> {
  if (changes.length === 0) return null;
  const changeSetId = crypto.randomUUID();
  await db.query(
    `INSERT INTO price_changes
       (change_set_id, property_id, room_id, rate_plan_id, kind, start_date, end_date,
        before_cents, after_cents, before_label, after_label, changed_by, undoes_change_set_id)
     SELECT $1, c."propertyId", c."roomId", c."ratePlanId", c.kind, c.start, c."end",
            c.before, c.after, c."beforeLabel", c."afterLabel", $3, $4
       FROM jsonb_to_recordset($2::jsonb) AS c(
         "propertyId" uuid, "roomId" uuid, "ratePlanId" uuid, kind text, start date, "end" date,
         before bigint, after bigint, "beforeLabel" text, "afterLabel" text)`,
    [changeSetId, JSON.stringify(changes), userId, undoes],
  );
  return changeSetId;
}

// ─────────────────────────────────────────────
// Base price
// ─────────────────────────────────────────────

async function writeBase(db: Queryable, rate: PricedRate, cents: number): Promise<RecordRow[]> {
  if (rate.bar_cents === cents) return [];
  await db.query(`UPDATE rate_plans SET bar_cents = $1, updated_at = NOW() WHERE id = $2`, [cents, rate.id]);
  return [
    {
      propertyId: rate.property_id,
      roomId: rate.room_id,
      ratePlanId: rate.id,
      kind: "base",
      start: null,
      end: null,
      // 0 is how a rate without a price is stored.
      before: rate.bar_cents || null,
      after: cents || null,
      beforeLabel: null,
      afterLabel: null,
    },
  ];
}

export async function saveBasePrice(
  db: Queryable,
  input: { ratePlanId: string; cents: number; userId: string; confirmKey?: string },
): Promise<PriceResult> {
  const rate = (await lockRates(db, [input.ratePlanId])).get(input.ratePlanId);
  if (!rate) return rateGone;
  const refused = belowLowest(rate, input.cents);
  if (refused) return refused;
  if (isBigChange(rate.bar_cents, input.cents)) {
    const question = askAbout(
      [
        {
          rateId: rate.id,
          rateName: rate.name,
          roomName: rate.room_name,
          start: null,
          end: null,
          beforeCents: rate.bar_cents,
          afterCents: input.cents,
        },
      ],
      input.confirmKey,
    );
    if (question) return question;
  }
  const changeSetId = await record(db, await writeBase(db, rate, input.cents), input.userId);
  return { ok: true, changeSetId, affected: 1 };
}

/**
 * Check and record the price a new rate starts with, in the transaction that
 * creates it. Nothing to compare with, so it is never asked about.
 */
export async function recordFirstPrice(db: Queryable, ratePlanId: string, userId: string): Promise<PriceResult> {
  const rate = (await lockRates(db, [ratePlanId])).get(ratePlanId);
  if (!rate) return rateGone;
  const refused = belowLowest(rate, rate.bar_cents);
  if (refused) return refused;
  const changeSetId = await record(
    db,
    [
      {
        propertyId: rate.property_id,
        roomId: rate.room_id,
        ratePlanId,
        kind: "base",
        start: null,
        end: null,
        before: null,
        after: rate.bar_cents,
        beforeLabel: null,
        afterLabel: null,
      },
    ],
    userId,
  );
  return { ok: true, changeSetId, affected: 1 };
}

// ─────────────────────────────────────────────
// Date prices
// ─────────────────────────────────────────────

/** A night's own price and its label; null = it follows the base price. */
type OwnPrice = { cents: number; label: string | null } | null;

/** The own price of each of these nights now, picked as the night's price is everywhere (managed-price-sql.ts). */
async function ownPrices(db: Queryable, ratePlanId: string, nights: string[]): Promise<Map<string, OwnPrice>> {
  const found = await rows<{ date: string; cents: number | null; label: string | null }>(
    db,
    `SELECT d.day::text AS date, o.cents, o.label
       FROM unnest($2::date[]) AS d(day)
       LEFT JOIN LATERAL (
         SELECT price_per_night_cents::float8 AS cents, label
           FROM rate_overrides
          WHERE rate_plan_id = $1 AND is_active AND start_date <= d.day AND end_date >= d.day
          ORDER BY priority DESC, created_at DESC, id DESC
          LIMIT 1
       ) o ON true`,
    [ratePlanId, nights],
  );
  return new Map(found.map((f) => [f.date, f.cents === null ? null : { cents: f.cents, label: f.label }]));
}

const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Consecutive nights for which `same` holds, as ranges. `nights` in date order. */
function runsOf<T extends { date: string }>(nights: T[], same: (a: T, b: T) => boolean): { start: string; end: string; first: T }[] {
  const runs: { start: string; end: string; first: T }[] = [];
  for (const night of nights) {
    const last = runs.at(-1);
    if (last && nextDay(last.end) === night.date && same(last.first, night)) last.end = night.date;
    else runs.push({ start: night.date, end: night.date, first: night });
  }
  return runs;
}

const sameOwn = (a: OwnPrice, b: OwnPrice) => a?.cents === b?.cents && (a?.label ?? null) === (b?.label ?? null);

interface NightChange {
  date: string;
  before: OwnPrice;
  after: OwnPrice;
}

/** Set each night to its `after`. Nights outside these keep what they have. */
async function writeNights(db: Queryable, ratePlanId: string, nights: NightChange[], userId: string): Promise<number> {
  let affected = 0;
  for (const run of runsOf(nights, (a, b) => sameOwn(a.after, b.after))) {
    affected += await clearDates(db, "price", ratePlanId, run.start, run.end);
    if (run.first.after === null) continue;
    await db.query(
      `INSERT INTO rate_overrides
         (rate_plan_id, label, start_date, end_date, price_per_night_cents, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [ratePlanId, run.first.after.label, run.start, run.end, run.first.after.cents, userId],
    );
    affected += 1;
  }
  return affected;
}

function nightRecords(rate: PricedRate, nights: NightChange[]): RecordRow[] {
  return runsOf(
    nights.filter((n) => !sameOwn(n.before, n.after)),
    (a, b) => sameOwn(a.before, b.before) && sameOwn(a.after, b.after),
  ).map((run) => ({
    propertyId: rate.property_id,
    roomId: rate.room_id,
    ratePlanId: rate.id,
    kind: "dates",
    start: run.start,
    end: run.end,
    before: run.first.before?.cents ?? null,
    after: run.first.after?.cents ?? null,
    beforeLabel: run.first.before?.label ?? null,
    afterLabel: run.first.after?.label ?? null,
  }));
}

export interface DatePriceInput {
  ratePlanId: string;
  dates: string[];
  /** Null takes the nights' own price away: they follow the base price again. */
  price: number | null;
  label: string | null;
}

/** Save the date prices of one publish: all of them, or none. */
export async function saveDatePrices(
  db: Queryable,
  input: { changes: DatePriceInput[]; userId: string; confirmKey?: string },
): Promise<PriceResult> {
  const wanted = new Map<string, Map<string, OwnPrice>>();
  for (const change of input.changes) {
    const nights = wanted.get(change.ratePlanId) ?? new Map<string, OwnPrice>();
    for (const date of change.dates) {
      nights.set(date, change.price === null ? null : { cents: change.price, label: change.label });
    }
    wanted.set(change.ratePlanId, nights);
  }

  const rates = await lockRates(db, [...wanted.keys()]);
  const plans: { rate: PricedRate; nights: NightChange[] }[] = [];
  const big: BigPriceChange[] = [];
  for (const [ratePlanId, nights] of wanted) {
    const rate = rates.get(ratePlanId);
    if (!rate) return rateGone;
    const dates = [...nights.keys()].sort();
    const before = await ownPrices(db, ratePlanId, dates);
    const changes = dates.map((date) => ({ date, before: before.get(date) ?? null, after: nights.get(date) ?? null }));
    for (const { after } of changes) {
      const refused = after && belowLowest(rate, after.cents);
      if (refused) return refused;
    }
    const guestPrices = changes.map((c) => ({
      date: c.date,
      from: c.before?.cents ?? rate.bar_cents,
      to: c.after?.cents ?? rate.bar_cents,
    }));
    for (const run of runsOf(
      guestPrices.filter((p) => isBigChange(p.from, p.to)),
      (a, b) => a.from === b.from && a.to === b.to,
    )) {
      big.push({
        rateId: rate.id,
        rateName: rate.name,
        roomName: rate.room_name,
        start: run.start,
        end: run.end,
        beforeCents: run.first.from,
        afterCents: run.first.to,
      });
    }
    plans.push({ rate, nights: changes });
  }
  const question = askAbout(big, input.confirmKey);
  if (question) return question;

  let affected = 0;
  const records: RecordRow[] = [];
  for (const { rate, nights } of plans) {
    affected += await writeNights(db, rate.id, nights, input.userId);
    records.push(...nightRecords(rate, nights));
  }
  return { ok: true, changeSetId: await record(db, records, input.userId), affected };
}

// ─────────────────────────────────────────────
// Lowest price
// ─────────────────────────────────────────────

interface LockedRoom {
  id: string;
  name: string;
  property_id: string;
  min_price_cents: number | null;
}

async function lockRoom(db: Queryable, roomId: string): Promise<LockedRoom | undefined> {
  return (
    await rows<LockedRoom>(
      db,
      `SELECT id, name, property_id, min_price_cents::float8 AS min_price_cents
         FROM rooms WHERE id = $1 AND archived_at IS NULL FOR NO KEY UPDATE`,
      [roomId],
    )
  )[0];
}

async function writeLowest(db: Queryable, room: LockedRoom, cents: number | null): Promise<RecordRow[]> {
  if (room.min_price_cents === cents) return [];
  await db.query(`UPDATE rooms SET min_price_cents = $1, updated_at = NOW() WHERE id = $2`, [cents, room.id]);
  return [
    {
      propertyId: room.property_id,
      roomId: room.id,
      ratePlanId: null,
      kind: "lowest_price",
      start: null,
      end: null,
      before: room.min_price_cents,
      after: cents,
      beforeLabel: null,
      afterLabel: null,
    },
  ];
}

/** Set the least a night in this room may cost, or null for none. */
export async function saveLowestPrice(
  db: Queryable,
  input: { roomId: string; cents: number | null; userId: string; confirmKey?: string },
): Promise<PriceResult> {
  const room = await lockRoom(db, input.roomId);
  if (!room) return { ok: false, code: "not_found", error: "Room type not found" };

  if (input.cents !== null && input.cents > (room.min_price_cents ?? 0)) {
    const lifts = (
      await rows<{ id: string; name: string; bar_cents: number; dates: number }>(
        db,
        `SELECT rp.id, rp.name, rp.bar_cents::float8 AS bar_cents,
                (SELECT count(DISTINCT d)::int
                   FROM rate_overrides o
                  CROSS JOIN LATERAL generate_series(
                          GREATEST(o.start_date, (now() AT TIME ZONE p.timezone)::date), o.end_date, INTERVAL '1 day') AS d
                  WHERE o.rate_plan_id = rp.id AND o.is_active AND o.price_per_night_cents < $2) AS dates
           FROM rate_plans rp
           JOIN rooms r ON r.id = rp.room_id
           JOIN properties p ON p.id = r.property_id
          WHERE rp.room_id = $1 AND rp.archived_at IS NULL
          ORDER BY rp.sort_order, rp.name, rp.id`,
        [room.id, input.cents],
      )
    )
      .map((r) => ({
        rateId: r.id,
        rateName: r.name,
        baseCents: r.bar_cents > 0 && r.bar_cents < input.cents! ? r.bar_cents : null,
        dates: r.dates,
      }))
      .filter((l) => l.baseCents !== null || l.dates > 0);
    const confirmKey = [input.cents, ...lifts.map((l) => `${l.rateId}:${l.baseCents ?? ""}:${l.dates}`)].join("|");
    if (lifts.length > 0 && confirmKey !== input.confirmKey) {
      return {
        ok: false,
        code: "lifts",
        error: `Some prices in ${room.name} are under ${formatCents(input.cents)}. Guests will pay ${formatCents(input.cents)} for those nights.`,
        lifts,
        confirmKey,
      };
    }
  }

  const changeSetId = await record(db, await writeLowest(db, room, input.cents), input.userId);
  return { ok: true, changeSetId, affected: 1 };
}

// ─────────────────────────────────────────────
// History and undo
// ─────────────────────────────────────────────

export interface PriceHistoryChange {
  kind: "base" | "dates" | "lowest_price";
  roomName: string;
  rateName: string | null;
  start: string | null;
  end: string | null;
  beforeCents: number | null;
  afterCents: number | null;
}

export interface PriceHistoryEntry {
  /** The change set, which undo takes. */
  id: string;
  /** ISO time. */
  at: string;
  /** Null when that person's account is gone. */
  by: string | null;
  /** The change set this one undid, if it is an undo. */
  undoes: string | null;
  undone: boolean;
  changes: PriceHistoryChange[];
}

/** How many saves the history panel shows. */
export const PRICE_HISTORY_LIMIT = 50;

/** The hotel's last price changes, newest first; with `roomId`, only that room's. */
export async function loadPriceHistory(
  db: Queryable,
  input: { propertyId: string; roomId?: string },
): Promise<PriceHistoryEntry[]> {
  const found = await rows<PriceHistoryEntry & { at: Date | string }>(
    db,
    `WITH sets AS (
       SELECT change_set_id, max(created_at) AS at, max(changed_by) AS changed_by,
              (array_agg(undoes_change_set_id))[1] AS undoes
         FROM price_changes
        WHERE property_id = $1 AND ($2::uuid IS NULL OR room_id = $2)
        GROUP BY change_set_id
        ORDER BY max(created_at) DESC, change_set_id
        LIMIT $3
     )
     SELECT s.change_set_id AS id, s.at, u.name AS by, s.undoes,
            EXISTS (SELECT 1 FROM price_changes x
                     WHERE x.undoes_change_set_id = s.change_set_id AND x.property_id = $1) AS undone,
            (SELECT json_agg(json_build_object(
                      'kind', c.kind, 'roomName', r.name, 'rateName', rp.name,
                      'start', c.start_date, 'end', c.end_date,
                      'beforeCents', c.before_cents, 'afterCents', c.after_cents)
                    ORDER BY r.name, rp.name, c.start_date)
               FROM price_changes c
               JOIN rooms r ON r.id = c.room_id
               LEFT JOIN rate_plans rp ON rp.id = c.rate_plan_id
              WHERE c.change_set_id = s.change_set_id AND c.property_id = $1) AS changes
       FROM sets s
       LEFT JOIN "user" u ON u.id = s.changed_by
      ORDER BY s.at DESC, s.change_set_id`,
    [input.propertyId, input.roomId ?? null, PRICE_HISTORY_LIMIT],
  );
  return found.map((f) => ({ ...f, at: new Date(f.at).toISOString() }));
}

const changedAgain = {
  ok: false,
  code: "changed_again",
  error: "One of these prices was changed again later. Undo that change first, or set the price by hand.",
} as const;
const changeGone = { ok: false, code: "not_found", error: "That change is no longer there." } as const;

/**
 * Put every price of one save back to what it was, as a new change set. All of
 * it or nothing: refused when any of those prices is no longer what that save
 * made it, whoever or whatever changed it since.
 */
export async function undoPriceChange(
  db: Queryable,
  input: { changeSetId: string; propertyId: string; userId: string },
): Promise<UndoResult> {
  const changes = await rows<{
    room_id: string;
    rate_plan_id: string | null;
    kind: RecordRow["kind"];
    start: string | null;
    end: string | null;
    before: number | null;
    after: number | null;
    before_label: string | null;
  }>(
    db,
    `SELECT room_id, rate_plan_id, kind, start_date::text AS start, end_date::text AS "end",
            before_cents::float8 AS before, after_cents::float8 AS after, before_label
       FROM price_changes WHERE change_set_id = $1 AND property_id = $2
      ORDER BY room_id, rate_plan_id, start_date`,
    [input.changeSetId, input.propertyId],
  );
  if (changes.length === 0) return changeGone;

  const records: RecordRow[] = [];
  const writes: (() => Promise<number>)[] = [];
  const rates = await lockRates(db, [...new Set(changes.flatMap((c) => c.rate_plan_id ?? []))]);
  const nightsByRate = new Map<string, NightChange[]>();

  for (const change of changes) {
    if (change.kind === "lowest_price") {
      const room = await lockRoom(db, change.room_id);
      if (!room) return changeGone;
      if (room.min_price_cents !== change.after) return changedAgain;
      writes.push(async () => records.push(...(await writeLowest(db, room, change.before))));
      continue;
    }

    const rate = rates.get(change.rate_plan_id!);
    if (!rate) return changeGone;
    if (change.before !== null && belowLowest(rate, change.before)) {
      return {
        ok: false,
        code: "below_lowest",
        error: `The old price (${formatCents(change.before)}) is under the lowest price for ${rate.room_name}, ${formatCents(rate.min_price_cents!)}. Change the lowest price first.`,
      };
    }
    if (change.kind === "base") {
      if (rate.bar_cents !== (change.after ?? 0)) return changedAgain;
      if (change.before === null && rate.is_active) {
        return {
          ok: false,
          code: "on_sale",
          error: `${rate.name} had no price before this, and it is on sale. Switch the rate off first, or set another price.`,
        };
      }
      writes.push(async () => records.push(...(await writeBase(db, rate, change.before ?? 0))));
      continue;
    }

    const nights: string[] = [];
    for (let day = change.start!; day <= change.end!; day = nextDay(day)) nights.push(day);
    const now = await ownPrices(db, rate.id, nights);
    if (nights.some((day) => (now.get(day)?.cents ?? null) !== change.after)) return changedAgain;
    const list = nightsByRate.get(rate.id) ?? [];
    for (const date of nights) {
      list.push({
        date,
        before: now.get(date) ?? null,
        after: change.before === null ? null : { cents: change.before, label: change.before_label },
      });
    }
    nightsByRate.set(rate.id, list);
  }
  for (const [ratePlanId, nights] of nightsByRate) {
    const rate = rates.get(ratePlanId)!;
    writes.push(async () => {
      records.push(...nightRecords(rate, nights));
      return writeNights(db, ratePlanId, nights, input.userId);
    });
  }

  for (const write of writes) await write();
  const changeSetId = await record(db, records, input.userId, input.changeSetId);
  return { ok: true, changeSetId, affected: changes.length };
}
