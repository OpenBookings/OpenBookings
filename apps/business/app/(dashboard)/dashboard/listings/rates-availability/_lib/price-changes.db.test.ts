/**
 * Checking, recording and undoing price changes, against a real Postgres. One
 * transaction per test, rolled back (as clear-dates.db.test.ts).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrations, connectionString, describeWithDb, seedProperty } from "@openbookings/db/testing";
import { PRICE_CHANGE_CONFIRM_PERCENT } from "@openbookings/pricing";
import { changePercentText, isBigChange } from "./price-change-rules";
import {
  loadPriceHistory,
  saveBasePrice,
  saveDatePrices,
  saveLowestPrice,
  undoPriceChange,
} from "./price-changes";

const HOST = "host-1";

describe("which change is asked about", () => {
  test("more than 25%, up or down; exactly 25% and a first price are not", () => {
    expect(PRICE_CHANGE_CONFIRM_PERCENT).toBe(25);
    expect(isBigChange(10000, 12500)).toBe(false);
    expect(isBigChange(10000, 12501)).toBe(true);
    expect(isBigChange(10000, 7500)).toBe(false);
    expect(isBigChange(10000, 7499)).toBe(true);
    expect(isBigChange(0, 500000)).toBe(false);
  });

  test("the question never shows the 25% that isn't asked about", () => {
    expect(changePercentText(10000, 12501)).toBe("+26%");
    expect(changePercentText(15000, 1500)).toBe("−90%");
    expect(changePercentText(16500, 23000)).toBe("+40%");
  });
});

describeWithDb("price changes", () => {
  let db: Client;
  let ids: { propertyId: string; roomId: string; ratePlanId: string };

  beforeAll(async () => {
    db = new Client({ connectionString });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    await db.query("BEGIN");
    await applyPendingMigrations(db);
    ids = await seedProperty(db); // one rate, on sale at €100
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const base = (cents: number, confirmKey?: string) =>
    saveBasePrice(db, { ratePlanId: ids.ratePlanId, cents, userId: HOST, confirmKey });
  const dates = (
    changes: { dates: string[]; price: number | null; label?: string | null }[],
    confirmKey?: string,
  ) =>
    saveDatePrices(db, {
      changes: changes.map((c) => ({ ratePlanId: ids.ratePlanId, label: null, ...c })),
      userId: HOST,
      confirmKey,
    });
  const undo = (changeSetId: string, propertyId = ids.propertyId) =>
    undoPriceChange(db, { changeSetId, propertyId, userId: HOST });
  const barCents = async () =>
    Number((await db.query(`SELECT bar_cents FROM rate_plans WHERE id = $1`, [ids.ratePlanId])).rows[0].bar_cents);
  const own = async () =>
    (
      await db.query(
        `SELECT start_date::text AS from, end_date::text AS to, price_per_night_cents::int AS cents, label
           FROM rate_overrides WHERE rate_plan_id = $1 AND is_active ORDER BY start_date`,
        [ids.ratePlanId],
      )
    ).rows;
  /** The saved change set's id; fails the test when the save was refused or asked about. */
  const saved = (result: Awaited<ReturnType<typeof base>>) => {
    if (!result.ok) throw new Error(`not saved: ${JSON.stringify(result)}`);
    return result.changeSetId!;
  };
  const asked = (result: Awaited<ReturnType<typeof base>>) => {
    if (result.ok || result.code !== "price_change") throw new Error(`not asked: ${JSON.stringify(result)}`);
    return result;
  };

  describe("a base price", () => {
    test("a small change saves and is recorded with who, before and after", async () => {
      saved(await base(12000));
      expect(await barCents()).toBe(12000);
      expect(await loadPriceHistory(db, { propertyId: ids.propertyId })).toMatchObject([
        { undone: false, changes: [{ kind: "base", beforeCents: 10000, afterCents: 12000, rateName: "Room only", roomName: "Double" }] },
      ]);
    });

    test("a big one is asked about first, and nothing is written", async () => {
      const question = asked(await base(1500));
      expect(question.changes).toEqual([
        { rateId: ids.ratePlanId, rateName: "Room only", roomName: "Double", start: null, end: null, beforeCents: 10000, afterCents: 1500 },
      ]);
      expect(await barCents()).toBe(10000);
      expect(await loadPriceHistory(db, { propertyId: ids.propertyId })).toEqual([]);

      saved(await base(1500, question.confirmKey));
      expect(await barCents()).toBe(1500);
    });

    test("a yes given to another old price doesn't count", async () => {
      const question = asked(await base(1500));
      saved(await base(11000)); // a colleague, meanwhile
      const again = asked(await base(1500, question.confirmKey));
      expect(again.changes[0]!.beforeCents).toBe(11000);
      expect(await barCents()).toBe(11000);
    });

    test("under the room's lowest price it is refused, confirmed or not", async () => {
      await db.query(`UPDATE rooms SET min_price_cents = 9000 WHERE id = $1`, [ids.roomId]);
      expect(await base(8999)).toMatchObject({ ok: false, code: "below_lowest", error: "The lowest price for Double is €90. Enter that or more, or change the lowest price first." });
      expect(saved(await base(9000))).toBeString();
    });

    test("saving the same price again records nothing", async () => {
      expect(await base(10000)).toEqual({ ok: true, changeSetId: null, affected: 1 });
      expect(await loadPriceHistory(db, { propertyId: ids.propertyId })).toEqual([]);
    });
  });

  describe("date prices", () => {
    test("without a price of its own, a date is compared with the base price", async () => {
      const question = asked(await dates([{ dates: ["2031-07-01", "2031-07-02"], price: 13000 }]));
      expect(question.changes).toMatchObject([{ start: "2031-07-01", end: "2031-07-02", beforeCents: 10000, afterCents: 13000 }]);
      expect(await own()).toEqual([]);
    });

    test("the question groups nights with the same old and new price into ranges", async () => {
      saved(await dates([{ dates: ["2031-07-03"], price: 12000 }]));
      const question = asked(await dates([{ dates: ["2031-07-01", "2031-07-02", "2031-07-03", "2031-07-05"], price: 20000 }]));
      expect(question.changes.map((c) => [c.start, c.end, c.beforeCents])).toEqual([
        ["2031-07-01", "2031-07-02", 10000],
        ["2031-07-03", "2031-07-03", 12000],
        ["2031-07-05", "2031-07-05", 10000],
      ]);
    });

    test("taking a date price away is compared with the base price it falls back to", async () => {
      saved(await dates([{ dates: ["2031-07-01"], price: 12000 }]));
      await db.query(`UPDATE rate_plans SET bar_cents = 5000 WHERE id = $1`, [ids.ratePlanId]);
      const question = asked(await dates([{ dates: ["2031-07-01"], price: null }]));
      expect(question.changes).toMatchObject([{ beforeCents: 12000, afterCents: 5000 }]);
    });

    test("under the lowest price the whole save is refused", async () => {
      await db.query(`UPDATE rooms SET min_price_cents = 9000 WHERE id = $1`, [ids.roomId]);
      expect(
        await dates([{ dates: ["2031-07-01"], price: 10500 }, { dates: ["2031-07-02"], price: 8000 }]),
      ).toMatchObject({ ok: false, code: "below_lowest" });
      expect(await own()).toEqual([]);
    });

    test("of two prices for one date in a save, the last one counts", async () => {
      saved(await dates([{ dates: ["2031-07-01"], price: 10500 }, { dates: ["2031-07-01"], price: 11000 }]));
      expect(await own()).toMatchObject([{ cents: 11000 }]);
    });
  });

  describe("undo", () => {
    test("puts a base price back, as a change of its own", async () => {
      const set = saved(await base(12000));
      expect(await undo(set)).toMatchObject({ ok: true });
      expect(await barCents()).toBe(10000);
      const history = await loadPriceHistory(db, { propertyId: ids.propertyId });
      expect(history).toHaveLength(2);
      expect(history.find((h) => h.id === set)!.undone).toBe(true);
      expect(history.find((h) => h.undoes === set)!.changes).toMatchObject([{ beforeCents: 12000, afterCents: 10000 }]);
    });

    test("gives every date its own old price and label back, and no price where there was none", async () => {
      saved(await dates([
        { dates: ["2031-07-01"], price: 11000, label: "Fair" },
        { dates: ["2031-07-02"], price: 12000 },
      ]));
      const set = saved(await dates([{ dates: ["2031-07-01", "2031-07-02", "2031-07-03"], price: 10500 }]));
      expect(await undo(set)).toMatchObject({ ok: true });
      expect(await own()).toEqual([
        { from: "2031-07-01", to: "2031-07-01", cents: 11000, label: "Fair" },
        { from: "2031-07-02", to: "2031-07-02", cents: 12000, label: null },
      ]);
    });

    test("is refused when the price changed again, also outside the history", async () => {
      const first = saved(await base(11000));
      await db.query(`UPDATE rate_plans SET bar_cents = 11500 WHERE id = $1`, [ids.ratePlanId]);
      expect(await undo(first)).toMatchObject({ ok: false, code: "changed_again" });
      expect(await barCents()).toBe(11500);

      const second = saved(await dates([{ dates: ["2031-07-01", "2031-07-02"], price: 11000 }]));
      saved(await dates([{ dates: ["2031-07-02"], price: 11100 }]));
      expect(await undo(second)).toMatchObject({ ok: false, code: "changed_again" });
      expect(await own()).toMatchObject([{ cents: 11000 }, { cents: 11100 }]);
    });

    test("is refused when the old price is under today's lowest price", async () => {
      const set = saved(await base(12000));
      await db.query(`UPDATE rooms SET min_price_cents = 11000 WHERE id = $1`, [ids.roomId]);
      expect(await undo(set)).toMatchObject({ ok: false, code: "below_lowest" });
      expect(await barCents()).toBe(12000);
    });

    test("of a rate's first price is refused while it is on sale, and works once it is off", async () => {
      await db.query(`UPDATE rate_plans SET bar_cents = 0, is_active = false WHERE id = $1`, [ids.ratePlanId]);
      const set = saved(await base(9000));
      await db.query(`UPDATE rate_plans SET is_active = true WHERE id = $1`, [ids.ratePlanId]);
      expect(await undo(set)).toMatchObject({ ok: false, code: "on_sale" });
      expect(await barCents()).toBe(9000);
      await db.query(`UPDATE rate_plans SET is_active = false WHERE id = $1`, [ids.ratePlanId]);
      expect(await undo(set)).toMatchObject({ ok: true });
      expect(await barCents()).toBe(0);
    });

    test("another hotel's change reads as not found, and stays as it is", async () => {
      const set = saved(await base(12000));
      const other = await seedProperty(db);
      expect(await undo(set, other.propertyId)).toEqual({ ok: false, code: "not_found", error: "That change is no longer there." });
      expect(await undo(crypto.randomUUID())).toMatchObject({ ok: false, code: "not_found" });
      expect(await barCents()).toBe(12000);
      expect(await loadPriceHistory(db, { propertyId: other.propertyId })).toEqual([]);
    });

    test("is refused on an archived rate", async () => {
      const set = saved(await base(12000));
      await db.query(`UPDATE rate_plans SET archived_at = now(), is_active = false WHERE id = $1`, [ids.ratePlanId]);
      expect(await undo(set)).toMatchObject({ ok: false, code: "not_found" });
    });

    test("can itself be undone", async () => {
      const result = await undo(saved(await base(12000)));
      if (!result.ok) throw new Error(result.error);
      expect(await undo(result.changeSetId!)).toMatchObject({ ok: true });
      expect(await barCents()).toBe(12000);
    });
  });

  describe("the room's lowest price", () => {
    const lowest = (cents: number | null, confirmKey?: string) =>
      saveLowestPrice(db, { roomId: ids.roomId, cents, userId: HOST, confirmKey });

    test("saves, is recorded, and can be undone", async () => {
      const set = saved(await lowest(9000));
      expect(await loadPriceHistory(db, { propertyId: ids.propertyId })).toMatchObject([
        { changes: [{ kind: "lowest_price", beforeCents: null, afterCents: 9000, rateName: null }] },
      ]);
      expect(await undo(set)).toMatchObject({ ok: true });
      expect((await db.query(`SELECT min_price_cents FROM rooms WHERE id = $1`, [ids.roomId])).rows[0].min_price_cents).toBeNull();
    });

    test("says first which prices it would lift, counting only dates still to come", async () => {
      saved(await dates([{ dates: ["2020-07-01", "2031-07-01", "2031-07-02"], price: 10500 }, { dates: ["2031-07-09"], price: 12000 }]));
      const result = await lowest(11000);
      expect(result).toMatchObject({
        ok: false,
        code: "lifts",
        lifts: [{ rateId: ids.ratePlanId, rateName: "Room only", baseCents: 10000, dates: 2 }],
      });
      if (result.ok || result.code !== "lifts") throw new Error("unreachable");
      saved(await lowest(11000, result.confirmKey));
    });

    test("a rate without a price yet is not counted as lifted", async () => {
      await db.query(`UPDATE rate_plans SET bar_cents = 0, is_active = false WHERE id = $1`, [ids.ratePlanId]);
      saved(await lowest(11000));
    });
  });
});
