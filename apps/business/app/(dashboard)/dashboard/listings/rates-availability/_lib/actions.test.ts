import { beforeEach, describe, expect, test } from "bun:test";
import { mockModules } from "@/lib/mock-modules";

/**
 * Prices reach these actions as the text a host typed ("89,50", "120.25") and
 * are read into cents on the server. The fake database records what would be
 * written, so the assertion is on the cents that reach Postgres.
 */

type Call = { sql: string; values: unknown[] };
let calls: Call[] = [];
/** What the Non-refundable check reads: the room's rate plans. Empty unless a test sets it. */
let roomPlans: Record<string, unknown>[] = [];

const PROP = "11111111-1111-4111-8111-111111111111";
const PLAN = "44444444-4444-4444-8444-444444444444";

const record = async (sql: string, values: unknown[] = []) => {
  calls.push({ sql, values });
  if (sql.includes("includes_breakfast")) {
    if (sql.includes("WHERE id = $1")) return roomPlans.filter((p) => p.id === values[0]).map((p) => ({ ...p, room_id: "room-1" }));
    return roomPlans;
  }
  if (sql.includes("RETURNING room_id")) return [{ room_id: "room-1" }];
  if (sql.includes("AS version")) return [{ version: "v1" }];
  return [{ id: "row-1" }];
};

const realDb = await import("@openbookings/db");
const realAuthz = await import("@openbookings/authz");
const realManaged = await import("@/lib/apps/managed");
/** Whether the current hotel is managed by a connected app; each test sets it. */
let managed = false;
await mockModules(
  import.meta.dir,
  {
    "next/cache": () => ({ revalidatePath: () => {} }),
    "next/headers": () => ({ headers: async () => new Headers() }),
    "@/lib/apps/managed": () => ({
      ...realManaged,
      managedBy: async () => (managed ? { appKey: "siteminder", displayName: "SiteMinder" } : null),
    }),
    "@/lib/purge-property-page": () => ({ purgePropertyPage: async () => {} }),
    "@/lib/auth": () => ({ auth: { api: {} }, getServerSession: async () => ({ user: { id: "host-1" }, session: { id: "s1" } }) }),
    "@/lib/current-property": () => ({
      currentPropertyPin: async () => ({ currentPropertyId: PROP }),
      pinnedAccess: async () => "ok",
      switchedReason: () => ({}),
    }),
    "@openbookings/authz": () => ({
      ...realAuthz,
      ratePlanRatesConfirmed: async () => true,
      roomRatesConfirmed: async () => true,
      userOwnsRatePlan: async () => true,
      userOwnsRoom: async () => true,
    }),
    "@openbookings/db": () => ({
      ...realDb,
      query: record,
      withTransaction: async (fn: (client: unknown) => Promise<unknown>) =>
        fn({
          query: async (sql: string, values: unknown[] = []) => {
            const rows = await record(sql, values);
            return { rows, rowCount: rows.length };
          },
        }),
    }),
  },
  ["@/lib/auth"],
);

const actions = await import("./actions");
const { publishAriChanges, setBaseRate, createRatePlan, setRestriction } = actions;

beforeEach(() => {
  calls = [];
  managed = false;
  roomPlans = [];
});

const planRow = (id: string, name: string, bar_cents: number, is_refundable: boolean) => ({
  id,
  name,
  is_active: true,
  is_refundable,
  bar_cents,
  includes_breakfast: false,
  includes_lunch: false,
  includes_dinner: false,
});

const wrote = (table: string) =>
  calls.some((c) => c.sql.includes(`UPDATE ${table}`) || c.sql.includes(`INSERT INTO ${table}`));

describe("setBaseRate", () => {
  test('"89,50" stores bar_cents 8950', async () => {
    expect(await setBaseRate({ ratePlanId: PLAN, bar: "89,50" })).toEqual({ ok: true, affected: 1 });
    const update = calls.find((c) => c.sql.includes("UPDATE rate_plans SET bar_cents"));
    expect(update?.values).toEqual([8950, PLAN]);
  });

  test("text that is not an amount is refused before anything is written", async () => {
    expect(await setBaseRate({ ratePlanId: PLAN, bar: "89.505" })).toEqual({ ok: false, error: "Use at most two decimals, without a thousands separator" });
    expect(await setBaseRate({ ratePlanId: PLAN, bar: "1.234,50" })).toMatchObject({ ok: false });
    expect(await setBaseRate({ ratePlanId: PLAN, bar: "0" })).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });
});

describe("setBaseRate and the Non-refundable comparison (Annex B B.4)", () => {
  test("a non-refundable price at or above its comparable rate is asked about, not written", async () => {
    roomPlans = [planRow(PLAN, "Saver", 9000, false), planRow("flex", "Flexible", 19610, true)];
    const result = await setBaseRate({ ratePlanId: PLAN, bar: "200" });
    expect(result).toMatchObject({
      ok: false,
      code: "non_refundable",
      warnings: [{ rateName: "Saver", comparableName: "Flexible", comparableCents: 19610, moreCents: 390, recommendedMaxCents: 17649 }],
    });
    expect(wrote("rate_plans")).toBe(false);
  });

  test("confirmed, the same price is saved", async () => {
    roomPlans = [planRow(PLAN, "Saver", 9000, false), planRow("flex", "Flexible", 19610, true)];
    expect(await setBaseRate({ ratePlanId: PLAN, bar: "200", confirmed: true })).toEqual({ ok: true, affected: 1 });
    expect(wrote("rate_plans")).toBe(true);
  });

  test("lowering a refundable rate under a non-refundable one is asked about too", async () => {
    roomPlans = [planRow(PLAN, "Flexible", 19610, true), planRow("nr", "Saver", 15000, false)];
    expect(await setBaseRate({ ratePlanId: PLAN, bar: "150" })).toMatchObject({
      code: "non_refundable",
      warnings: [{ rateName: "Saver", comparableName: "Flexible" }],
    });
  });

  test("below its comparable rate, even by less than 10%, saves without a question", async () => {
    roomPlans = [planRow(PLAN, "Saver", 9000, false), planRow("flex", "Flexible", 19610, true)];
    expect(await setBaseRate({ ratePlanId: PLAN, bar: "190" })).toEqual({ ok: true, affected: 1 });
  });
});

describe("createRatePlan", () => {
  test("the base rate is read into cents", async () => {
    const input = { roomId: "22222222-2222-4222-8222-222222222222", name: "Flexible", bar: "99.99", currency: "EUR" as const, isRefundable: true, minStay: 1, maxStay: null };
    expect(await createRatePlan(input)).toEqual({ ok: true, affected: 1 });
    const insert = calls.find((c) => c.sql.includes("INSERT INTO rate_plans"));
    expect(insert?.sql).toContain("bar_cents");
    expect(insert?.values[2]).toBe(9999);
  });

  test("a non-refundable plan at or above a refundable one is asked about; confirmed, it is created", async () => {
    roomPlans = [planRow("flex", "Flexible", 10000, true)];
    const input = { roomId: "22222222-2222-4222-8222-222222222222", name: "Saver", bar: "100", currency: "EUR" as const, isRefundable: false, minStay: 1, maxStay: null };
    expect(await createRatePlan(input)).toMatchObject({ ok: false, code: "non_refundable" });
    expect(wrote("rate_plans")).toBe(false);
    expect(await createRatePlan({ ...input, confirmed: true })).toEqual({ ok: true, affected: 1 });
    expect(wrote("rate_plans")).toBe(true);
  });
});

/** The new price itself; clearing a range also inserts, for the dates it keeps (clear-dates.ts). */
const setsNightPrice = (c: Call) => c.sql.trimStart().startsWith("INSERT INTO rate_overrides");

describe("publishAriChanges", () => {
  const publish = (price: string | null) =>
    publishAriChanges({
      propertyId: PROP,
      windows: [{ from: "2031-03-01", to: "2031-03-31", version: "v1" }],
      changes: [{ type: "price", ratePlanId: PLAN, dates: ["2031-03-10", "2031-03-11"], price }],
    });

  test('a grid price "120.25" stores 12025', async () => {
    expect(await publish("120.25")).toMatchObject({ ok: true });
    const insert = calls.find((c) => setsNightPrice(c));
    expect(insert?.sql).toContain("price_per_night_cents");
    expect(insert?.values).toEqual([PLAN, null, "2031-03-10", "2031-03-11", 12025, "host-1"]);
  });

  test("clearing a price writes no override", async () => {
    expect(await publish(null)).toMatchObject({ ok: true });
    expect(calls.some((c) => setsNightPrice(c))).toBe(false);
  });

  test("a price with three decimals is refused, and nothing is written", async () => {
    expect(await publish("120.255")).toEqual({ ok: false, error: "Use at most two decimals, without a thousands separator" });
    expect(calls).toEqual([]);
  });

  test("a zero night price is refused, like a zero base rate", async () => {
    expect(await publish("0")).toEqual({ ok: false, error: "Enter a price above 0" });
    expect(calls).toEqual([]);
  });

  // A draft staged on week 1, then week 3, published from week 3.
  const week1 = { from: "2031-03-03", to: "2031-03-09" };
  const week3 = { from: "2031-03-17", to: "2031-03-23" };
  const twoWeeks = (windows: { from: string; to: string; version: string }[]) =>
    publishAriChanges({
      propertyId: PROP,
      windows,
      changes: [
        { type: "price", ratePlanId: PLAN, dates: ["2031-03-04"], price: "100" },
        { type: "price", ratePlanId: PLAN, dates: ["2031-03-18"], price: "110" },
      ],
    });
  const versionReads = () => calls.filter((c) => c.sql.includes("AS version")).map((c) => c.values.slice(2));

  test("every window holding a staged date is checked, not only the one on screen", async () => {
    expect(await twoWeeks([{ ...week1, version: "v1" }, { ...week3, version: "v1" }])).toMatchObject({ ok: true });
    // Two checks inside the transaction, then the re-read of the visible window.
    expect(versionReads()).toEqual([
      [week1.from, week1.to],
      [week3.from, week3.to],
      [week3.from, week3.to],
    ]);
  });

  test("week 1 changed since it was loaded: the whole draft is refused", async () => {
    expect(await twoWeeks([{ ...week1, version: "old" }, { ...week3, version: "v1" }])).toMatchObject({
      ok: false,
      stale: true,
    });
    expect(wrote("rate_overrides")).toBe(false);
  });

  test("a staged date outside every window it sends is refused before anything runs", async () => {
    expect(await twoWeeks([{ ...week3, version: "v1" }])).toMatchObject({ ok: false, stale: true });
    expect(calls).toEqual([]);
  });
});

describe("createRatePlan base rate", () => {
  test("a zero base rate is refused", async () => {
    const input = { roomId: "22222222-2222-4222-8222-222222222222", name: "Flexible", bar: "0", currency: "EUR" as const, isRefundable: true, minStay: 1, maxStay: null };
    expect(await createRatePlan(input)).toMatchObject({ ok: false, error: "Enter a base rate above 0" });
    expect(wrote("rate_plans")).toBe(false);
  });
});

describe("stay rules replace the ones already on their dates", () => {
  const base = { ratePlanId: PLAN, startDate: "2031-07-10", endDate: "2031-07-12", note: null };
  const rule = { ...base, isClosed: false, minStay: 3, maxStay: null, closedToArrival: false, closedToDeparture: false };
  const clearsStayRules = (c: Call) => /UPDATE rate_plan_restrictions[\s\S]*NOT is_closed/.test(c.sql);
  const insertsRule = (c: Call) => /^\s*INSERT INTO rate_plan_restrictions/.test(c.sql);

  test("setting one clears the old one first", async () => {
    expect(await setRestriction(rule)).toMatchObject({ ok: true });
    const cleared = calls.findIndex(clearsStayRules);
    expect(cleared).toBeGreaterThanOrEqual(0);
    expect(calls.findIndex(insertsRule)).toBeGreaterThan(cleared);
  });

  test("closing a rate without a stay rule leaves its stay rules alone", async () => {
    await setRestriction({ ...rule, isClosed: true, minStay: null });
    expect(calls.some(clearsStayRules)).toBe(false);
  });
});

describe("a property managed by a connected app", () => {
  const ROOM = "22222222-2222-4222-8222-222222222222";
  const range = { startDate: "2031-03-10", endDate: "2031-03-12" };
  // Anywhere in the statement: clearDates writes from a WITH.
  const writes = () => calls.filter((c) => /\b(INSERT INTO|UPDATE|DELETE FROM)\s/.test(c.sql) && !/FOR UPDATE/.test(c.sql));

  const attempts: [string, () => Promise<unknown>][] = [
    ["setAvailability", () => actions.setAvailability({ ...range, roomId: ROOM, availableOverride: 2, blockedRooms: 0, totalRooms: null, note: null })],
    ["setRestriction", () => actions.setRestriction({ ...range, ratePlanId: PLAN, isClosed: true, minStay: null, maxStay: null, closedToArrival: false, closedToDeparture: false, note: null })],
    ["clearRestrictions", () => actions.clearRestrictions({ ...range, ratePlanId: PLAN, scope: "all" })],
    ["setBaseRate", () => setBaseRate({ ratePlanId: PLAN, bar: "89,50" })],
    ["closeRoomType", () => actions.closeRoomType({ ...range, roomId: ROOM, note: null })],
    ["reopenRoomType", () => actions.reopenRoomType({ ...range, roomId: ROOM })],
    [
      "publishAriChanges",
      () =>
        publishAriChanges({
          propertyId: PROP,
          windows: [{ from: "2031-03-01", to: "2031-03-31", version: "v1" }],
          changes: [{ type: "closure", ratePlanId: PLAN, dates: ["2031-03-10"] }],
        }),
    ],
  ];

  test.each(attempts)("%s is refused as managed-by-app and writes nothing", async (_name, run) => {
    managed = true;
    expect(await run()).toEqual({ ok: false, error: "This is managed by SiteMinder. Change it there.", code: "managed-by-app" });
    expect(writes()).toEqual([]);
  });

  test.each(attempts)("%s still writes on a property nobody manages", async (_name, run) => {
    expect(await run()).toMatchObject({ ok: true });
    expect(writes().length).toBeGreaterThan(0);
  });

  // R19: rate plans are structure. The hotel makes them here and links them in SiteMinder.
  test("createRatePlan still works while managed", async () => {
    managed = true;
    const result = await createRatePlan({ roomId: ROOM, name: "Flexible", bar: "99", currency: "EUR", isRefundable: true, minStay: 1, maxStay: null });
    expect(result).toMatchObject({ ok: true });
    expect(writes().some((c) => c.sql.includes("INSERT INTO rate_plans"))).toBe(true);
  });
});
