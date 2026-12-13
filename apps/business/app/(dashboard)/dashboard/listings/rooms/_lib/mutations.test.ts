import { describe, expect, test } from "bun:test";
import type { SessionLike } from "@openbookings/authz";
import {
  archiveRate,
  archiveRoom,
  createRoom,
  duplicateRate,
  NotFoundError,
  reorderRooms,
  saveRate,
  saveRoomAmenities,
  saveRoomIdentity,
  saveRoomSpace,
  setFeaturedRate,
  setRateActive,
  setRoomPublished,
  type MutationDeps,
} from "./mutations";

/**
 * Every mutation must refuse a caller who does not own the property, before
 * it writes anything. These run without a database: the fake answers the
 * ownership queries @openbookings/authz issues (the same `$1 = id, $2 = user`
 * shape as the real ones) and records every statement it is handed, so
 * "nothing was written" is a direct assertion rather than an inference.
 *
 * The owner control at the bottom proves the fake is not refusing everyone.
 */

const OWNER = "host-owner";
const STRANGER = "host-stranger";
const PROPERTY = "11111111-1111-1111-1111-111111111111";
const ROOM = "22222222-2222-2222-2222-222222222222";
const RATE = "33333333-3333-3333-3333-333333333333";
/** Another hotel of the owner's, current in another tab. */
const OTHER_PROPERTY = "44444444-4444-4444-4444-444444444444";
/** Another room of the owner's on PROPERTY; RATE is not one of its rates. */
const OTHER_ROOM = "55555555-5555-5555-5555-555555555555";

const session = (id: string): SessionLike => ({ user: { id, account_type: "business" } });

function fakeDeps(current: string = PROPERTY) {
  const statements: string[] = [];
  const calls: { sql: string; values: unknown[] }[] = [];
  const isWrite = (sql: string) => /^\s*(INSERT|UPDATE|DELETE)/i.test(sql);

  const queryOne = async <T,>(sql: string, values: unknown[] = []): Promise<T | null> => {
    statements.push(sql);
    // The authz package's three ownership checks.
    if (/SELECT TRUE AS ok/.test(sql)) {
      // A third value is the current-hotel pin: everything here is on PROPERTY.
      const [id, userId, pin] = values as [string, string, string | undefined];
      const known = [PROPERTY, ROOM, RATE, OTHER_ROOM].includes(id);
      const onCurrent = pin === undefined || pin === PROPERTY;
      return (known && userId === OWNER && onCurrent ? { ok: true } : null) as T | null;
    }
    if (/FROM rooms WHERE id = \$1 AND archived_at IS NULL/.test(sql)) {
      return { id: ROOM, is_active: false } as T;
    }
    if (/FROM rate_plans rp JOIN rooms r/.test(sql)) {
      return { id: RATE, room_id: ROOM, is_active: true, priced: true, room_published: false } as T;
    }
    if (/COUNT/.test(sql)) return { n: 0 } as T;
    if (/RETURNING id/.test(sql)) return { id: "new-id", name: "x" } as T;
    return null;
  };

  const query = async <T,>(sql: string, values: unknown[] = []): Promise<T[]> => {
    statements.push(sql);
    calls.push({ sql, values });
    if (/RETURNING r.id/.test(sql)) return (values[1] as string[]).map((id) => ({ id })) as T[];
    return [];
  };

  const deps: MutationDeps = {
    query,
    queryOne,
    transaction: (fn) => fn({ query, queryOne }),
    purge: async () => {},
    loadRoom: async () => null,
    pin: async () => ({ currentPropertyId: current }),
  };
  return { deps, writes: () => statements.filter(isWrite), calls };
}

function form(fields: Record<string, string | string[]>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    for (const value of Array.isArray(v) ? v : [v]) fd.append(k, value);
  }
  return fd;
}

const identityForm = () =>
  form({ roomId: ROOM, name: "Deluxe King", description: "x".repeat(60) });
const spaceForm = () =>
  form({ roomId: ROOM, sizeM2: "35", maxAdults: "2", maxChildren: "0", units: "3", bed_king: "1" });
const amenitiesForm = () =>
  form({ roomId: ROOM, amenityKeys: ["wifi"], featuredAmenityKeys: ["wifi"] });
const rateForm = (ratePlanId = "") =>
  form({ ratePlanId, roomId: ROOM, name: "Bed & Breakfast", minAdvanceDays: "0", maxAdvanceDays: "none", refundable: "true" });

describe("a stale tab still showing a hotel the owner switched away from", () => {
  const owner = session(OWNER);

  test.each([
    ["createRoom", (d: MutationDeps) => createRoom(owner, PROPERTY, d)],
    ["archiveRoom", (d: MutationDeps) => archiveRoom(owner, ROOM, d)],
    ["reorderRooms", (d: MutationDeps) => reorderRooms(owner, PROPERTY, [ROOM], d)],
    ["setRoomPublished", (d: MutationDeps) => setRoomPublished(owner, ROOM, false, d)],
    ["setRateActive", (d: MutationDeps) => setRateActive(owner, RATE, false, d)],
    ["duplicateRate", (d: MutationDeps) => duplicateRate(owner, RATE, d)],
    ["archiveRate", (d: MutationDeps) => archiveRate(owner, RATE, d)],
    ["setFeaturedRate", (d: MutationDeps) => setFeaturedRate(owner, ROOM, RATE, d)],
  ])("is refused by %s as property-switched, and nothing is written", async (_name, run) => {
    const { deps, writes } = fakeDeps(OTHER_PROPERTY);
    const result = await run(deps);
    expect(result).toMatchObject({ ok: false, reason: "property-switched" });
    expect(writes()).toEqual([]);
  });

  test.each([
    ["saveRoomIdentity", (d: MutationDeps) => saveRoomIdentity(owner, identityForm(), d)],
    ["saveRoomSpace", (d: MutationDeps) => saveRoomSpace(owner, spaceForm(), d)],
    ["saveRoomAmenities", (d: MutationDeps) => saveRoomAmenities(owner, amenitiesForm(), d)],
    ["saveRate (create)", (d: MutationDeps) => saveRate(owner, rateForm(), d)],
    ["saveRate (update)", (d: MutationDeps) => saveRate(owner, rateForm(RATE), d)],
  ])("is refused by %s, and nothing is written", async (_name, run) => {
    const { deps, writes } = fakeDeps(OTHER_PROPERTY);
    await expect(run(deps)).rejects.toBeInstanceOf(NotFoundError);
    expect(writes()).toEqual([]);
  });

  test("no current hotel refuses every write", async () => {
    const { deps, writes } = fakeDeps("");
    expect((await createRoom(owner, PROPERTY, deps)).ok).toBe(false);
    await expect(saveRoomIdentity(owner, identityForm(), deps)).rejects.toBeInstanceOf(NotFoundError);
    expect(writes()).toEqual([]);
  });

  test("a stranger's refusal carries no reason", async () => {
    const { deps } = fakeDeps(OTHER_PROPERTY);
    expect(await archiveRoom(session(STRANGER), ROOM, deps)).toEqual({ ok: false, error: "Room type not found" });
  });
});

describe("a host who does not own the property", () => {
  const stranger = session(STRANGER);

  test.each([
    ["saveRoomIdentity", (d: MutationDeps) => saveRoomIdentity(stranger, identityForm(), d)],
    ["saveRoomSpace", (d: MutationDeps) => saveRoomSpace(stranger, spaceForm(), d)],
    ["saveRoomAmenities", (d: MutationDeps) => saveRoomAmenities(stranger, amenitiesForm(), d)],
    ["saveRate (create)", (d: MutationDeps) => saveRate(stranger, rateForm(), d)],
    ["saveRate (update)", (d: MutationDeps) => saveRate(stranger, rateForm(RATE), d)],
  ])("is refused by %s, and nothing is written", async (_name, run) => {
    const { deps, writes } = fakeDeps();
    await expect(run(deps)).rejects.toBeInstanceOf(NotFoundError);
    expect(writes()).toEqual([]);
  });

  test.each([
    ["createRoom", (d: MutationDeps) => createRoom(stranger, PROPERTY, d)],
    ["archiveRoom", (d: MutationDeps) => archiveRoom(stranger, ROOM, d)],
    ["reorderRooms", (d: MutationDeps) => reorderRooms(stranger, PROPERTY, [ROOM], d)],
    ["setRoomPublished", (d: MutationDeps) => setRoomPublished(stranger, ROOM, false, d)],
    ["setRateActive", (d: MutationDeps) => setRateActive(stranger, RATE, false, d)],
    ["duplicateRate", (d: MutationDeps) => duplicateRate(stranger, RATE, d)],
    ["archiveRate", (d: MutationDeps) => archiveRate(stranger, RATE, d)],
    ["setFeaturedRate", (d: MutationDeps) => setFeaturedRate(stranger, ROOM, RATE, d)],
    ["setFeaturedRate (none)", (d: MutationDeps) => setFeaturedRate(stranger, ROOM, null, d)],
  ])("is refused by %s, and nothing is written", async (_name, run) => {
    const { deps, writes } = fakeDeps();
    const result = await run(deps);
    expect(result.ok).toBe(false);
    expect(writes()).toEqual([]);
  });

  test("gets the same answer as for an id that does not exist", async () => {
    const { deps } = fakeDeps();
    const theirs = await archiveRoom(stranger, ROOM, deps);
    const missing = await archiveRoom(session(OWNER), "99999999-9999-9999-9999-999999999999", deps);
    expect(theirs).toEqual(missing);
  });

  test("an unauthenticated session is refused", async () => {
    const { deps, writes } = fakeDeps();
    const anonymous = { user: { id: "" } } as SessionLike;
    expect((await createRoom(anonymous, PROPERTY, deps)).ok).toBe(false);
    await expect(saveRoomIdentity(anonymous, identityForm(), deps)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(writes()).toEqual([]);
  });
});

describe("the owner (control)", () => {
  const owner = session(OWNER);

  test("passes the same checks and writes", async () => {
    const { deps, writes } = fakeDeps();
    expect((await saveRoomIdentity(owner, identityForm(), deps)).success).toBe(true);
    expect((await setRateActive(owner, RATE, false, deps)).ok).toBe(true);
    expect((await reorderRooms(owner, PROPERTY, [ROOM], deps)).ok).toBe(true);
    expect(writes().length).toBe(3);
  });

  test("saving the space writes base occupancy, extra-guest fees, cots and extra beds", async () => {
    const { deps, calls } = fakeDeps();
    const fd = form({
      roomId: ROOM,
      sizeM2: "35",
      maxAdults: "3",
      maxChildren: "1",
      units: "3",
      bed_king: "1",
      baseOccupancy: "2",
      extraAdultFee: "20",
      extraChildFee: "10",
      cotsOn: "on",
      cotsMax: "1",
      cotFee: "",
      extraBedsOn: "on",
      extraBedsMax: "1",
      extraBedFee: "25",
    });
    const state = await saveRoomSpace(owner, fd, deps);
    expect(state.errors).toBeNull();
    const update = calls.find((c) => /UPDATE rooms/.test(c.sql))!;
    expect(update.sql).toContain("base_occupancy");
    expect(update.sql).toContain("extra_adult_fee_cents");
    expect(update.values).toEqual(expect.arrayContaining([2, 2000, 1000, 1, 0, 2500, false]));
  });

  test("featuring a rate writes the room's star, and drops the guest page's cache", async () => {
    const { deps } = fakeDeps();
    const purged: unknown[] = [];
    deps.purge = async (target) => {
      purged.push(target);
    };
    const written: unknown[][] = [];
    const queryOne = deps.queryOne;
    deps.queryOne = async (sql, values = []) => {
      if (/UPDATE rooms SET featured_rate_plan_id/.test(sql)) written.push(values);
      return queryOne(sql, values);
    };
    expect(await setFeaturedRate(owner, ROOM, RATE, deps)).toEqual({ ok: true });
    expect(await setFeaturedRate(owner, ROOM, null, deps)).toEqual({ ok: true });
    expect(written).toEqual([
      [RATE, ROOM],
      [null, ROOM],
    ]);
    expect(purged).toEqual([{ roomId: ROOM }, { roomId: ROOM }]);
  });

  test("a rate of another room is refused, even on the owner's own hotel", async () => {
    const { deps, writes } = fakeDeps();
    expect(await setFeaturedRate(owner, OTHER_ROOM, RATE, deps)).toEqual({ ok: false, error: "Rate not found" });
    expect(writes()).toEqual([]);
  });

  test("archiving a rate takes its star off the room, in the same transaction", async () => {
    const { deps, calls } = fakeDeps();
    let inTransaction = false;
    deps.transaction = async (fn) => {
      inTransaction = true;
      try {
        return await fn({ query: deps.query, queryOne: deps.queryOne });
      } finally {
        inTransaction = false;
      }
    };
    const seen: boolean[] = [];
    const query = deps.query;
    deps.query = async (sql, values) => {
      if (/featured_rate_plan_id = NULL/.test(sql)) seen.push(inTransaction);
      return query(sql, values);
    };
    expect((await archiveRate(owner, RATE, deps)).ok).toBe(true);
    expect(seen).toEqual([true]);
    expect(calls.find((c) => /featured_rate_plan_id = NULL/.test(c.sql))?.values).toEqual([ROOM, RATE]);
  });

  test("a new rate cannot be created active, because it has no price", async () => {
    const { deps, writes } = fakeDeps();
    const fd = rateForm();
    fd.append("active", "on");
    const state = await saveRate(owner, fd, deps);
    expect(state.success).toBe(false);
    expect(state.errors?.active?.[0]).toMatch(/no price/);
    expect(writes()).toEqual([]);
  });
});
