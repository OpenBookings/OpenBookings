import { beforeEach, describe, expect, it } from "bun:test";
import { mockModules } from "@/lib/mock-modules";

await mockModules(import.meta.dir, { "@/lib/auth": () => ({ getServerSession: async () => null }) }, ["@/lib/auth"]);

const { currentPropertyFor, pinnedAccess } = await import("./current-property");
const { activeOrgId } = await import("./active-org");
const { DEMO_ORG_ID } = await import("@openbookings/mode");

type Hotel = { property_id: string; property_name: string; organization_id: string; organization_name: string };
const hotel = (p: string, o: string): Hotel => ({ property_id: p, property_name: `Hotel ${p}`, organization_id: o, organization_name: `Org ${o}` });

/** A fake database: the hotels the user can read, the session's stored pointers, and the writes. */
type Stored = { activePropertyId: string | null; activeOrganizationId: string | null; lastPropertyId?: string | null };

function fake(hotels: Hotel[], stored: Stored | null, members: string[] = []) {
  const writes: unknown[][] = [];
  const query = async <T,>(text: string, values: unknown[] = []): Promise<T[]> => {
    if (text.includes("FROM properties p")) {
      return hotels.map((h) => ({ ...h, logo_url: null, role: "owner", has_property_access: false })) as T[];
    }
    if (text.includes(`FROM "member" WHERE "userId"`)) return members.map((id) => ({ id })) as T[];
    throw new Error(`unexpected query: ${text}`);
  };
  const queryOne = async <T,>(text: string, values: unknown[] = []): Promise<T | null> => {
    if (text.includes(`LEFT JOIN "session"`)) return stored as T | null;
    if (text.includes(`UPDATE "session"`)) {
      writes.push(values);
      return { id: values[2] } as T;
    }
    throw new Error(`unexpected queryOne: ${text}`);
  };
  return { query, queryOne, writes };
}

const session = (active: Record<string, unknown> = {}) => ({ user: { id: "u1" }, session: { id: "s1", ...active } });

describe("currentPropertyFor", () => {
  let db: ReturnType<typeof fake>;
  beforeEach(() => {
    db = fake([hotel("p1", "orgA"), hotel("p2", "orgB")], { activePropertyId: null, activeOrganizationId: null });
  });

  it("persists a fallback pick once, then leaves a stable pick alone", async () => {
    const first = await currentPropertyFor(session(), db);
    expect(first?.propertyId).toBe("p1");
    expect(db.writes).toEqual([["p1", "orgA", "s1", "u1"]]);

    const stable = fake([hotel("p1", "orgA")], { activePropertyId: "p1", activeOrganizationId: "orgA", lastPropertyId: "p1" });
    await currentPropertyFor(session(), stable);
    expect(stable.writes).toEqual([]);
  });

  it("persists when the property matches but the org pointer is stale", async () => {
    const stale = fake([hotel("p1", "orgA")], { activePropertyId: "p1", activeOrganizationId: "orgOld" });
    await currentPropertyFor(session(), stale);
    expect(stale.writes).toEqual([["p1", "orgA", "s1", "u1"]]);
  });

  it("does not persist a demo hotel it only fell back to, so a real hotel wins once there is one", async () => {
    // Testing mode, no hotel of their own yet: the demo hotel is the only pick.
    const demoOnly = fake([hotel("d1", DEMO_ORG_ID)], { activePropertyId: null, activeOrganizationId: null });
    expect((await currentPropertyFor(session(), demoOnly))?.propertyId).toBe("d1");
    expect(demoOnly.writes).toEqual([]);

    // Given a real hotel later: nothing stored, so the own hotel (listed first) wins and is persisted.
    const later = fake([hotel("p1", "orgA"), hotel("d1", DEMO_ORG_ID)], { activePropertyId: null, activeOrganizationId: null });
    expect((await currentPropertyFor(session(), later))?.propertyId).toBe("p1");
    expect(later.writes).toEqual([["p1", "orgA", "s1", "u1"]]);
  });

  it("keeps a demo hotel picked on purpose", async () => {
    const picked = fake([hotel("p1", "orgA"), hotel("d1", DEMO_ORG_ID)], {
      activePropertyId: "d1",
      activeOrganizationId: DEMO_ORG_ID,
      lastPropertyId: "d1",
    });
    expect((await currentPropertyFor(session(), picked))?.propertyId).toBe("d1");
    expect(picked.writes).toEqual([]);
  });

  it("uses a list the request already has instead of listing again", async () => {
    const stored = fake([], { activePropertyId: "p1", activeOrganizationId: "orgA", lastPropertyId: "p1" });
    const noListing = async <T,>(): Promise<T[]> => {
      throw new Error("listed again");
    };
    const p1 = {
      propertyId: "p1",
      propertyName: "Hotel p1",
      logoUrl: null,
      organizationId: "orgA",
      organizationName: "Org orgA",
      role: "owner",
      hasPropertyAccess: false,
    };
    const current = await currentPropertyFor(session(), { query: noListing, queryOne: stored.queryOne }, { list: Promise.resolve([p1]) });
    expect(current).toEqual(p1);
    expect(stored.writes).toEqual([]);
  });

  describe("the user's last hotel", () => {
    it("a new session opens on the last hotel and stores it on the session", async () => {
      const fresh = fake([hotel("p1", "orgA"), hotel("p2", "orgB")], {
        activePropertyId: null,
        activeOrganizationId: null,
        lastPropertyId: "p2",
      });
      expect((await currentPropertyFor(session(), fresh))?.propertyId).toBe("p2");
      expect(fresh.writes).toEqual([["p2", "orgB", "s1", "u1"]]);
    });

    it("remembers a stable session pick the user row does not have yet (another device switched)", async () => {
      const behind = fake([hotel("p1", "orgA"), hotel("p2", "orgB")], {
        activePropertyId: "p1",
        activeOrganizationId: "orgA",
        lastPropertyId: "p2",
      });
      expect((await currentPropertyFor(session(), behind))?.propertyId).toBe("p1");
      expect(behind.writes).toEqual([["p1", "orgA", "s1", "u1"]]);
    });

    it("writes nothing when the session and the last hotel agree", async () => {
      const same = fake([hotel("p1", "orgA")], { activePropertyId: "p1", activeOrganizationId: "orgA", lastPropertyId: "p1" });
      await currentPropertyFor(session(), same);
      expect(same.writes).toEqual([]);
    });

    it("ignores a last hotel the user can no longer reach", async () => {
      const stale = fake([hotel("p1", "orgA")], { activePropertyId: null, activeOrganizationId: null, lastPropertyId: "gone" });
      expect((await currentPropertyFor(session(), stale))?.propertyId).toBe("p1");
      expect(stale.writes).toEqual([["p1", "orgA", "s1", "u1"]]);
    });

    it("does not remember a demo hotel it only fell back to", async () => {
      const demoOnly = fake([hotel("d1", DEMO_ORG_ID)], { activePropertyId: null, activeOrganizationId: null, lastPropertyId: null });
      expect((await currentPropertyFor(session(), demoOnly))?.propertyId).toBe("d1");
      expect(demoOnly.writes).toEqual([]);
    });

    it("keeps a demo hotel the user last picked on purpose, and stores it on the new session", async () => {
      const picked = fake([hotel("p1", "orgA"), hotel("d1", DEMO_ORG_ID)], {
        activePropertyId: null,
        activeOrganizationId: null,
        lastPropertyId: "d1",
      });
      expect((await currentPropertyFor(session(), picked))?.propertyId).toBe("d1");
      expect(picked.writes).toEqual([["d1", DEMO_ORG_ID, "s1", "u1"]]);
    });
  });

  it("returns null and writes nothing when no hotel is reachable", async () => {
    const none = fake([], null);
    expect(await currentPropertyFor(session(), none)).toBeNull();
    expect(none.writes).toEqual([]);
  });
});

describe("pinnedAccess", () => {
  const CURRENT = { currentPropertyId: "11111111-1111-4111-8111-111111111111" };
  /** A fake authz check: the target is reachable, and on the current hotel only when `onCurrent`. */
  const check = (reachable: boolean, onCurrent: boolean) => {
    const pins: unknown[] = [];
    const fn = async (pin: { currentPropertyId?: string }) => {
      pins.push(pin);
      return reachable && (pin.currentPropertyId === undefined || onCurrent);
    };
    return { fn, pins };
  };

  it("passes a target on the current hotel with one check", async () => {
    const { fn, pins } = check(true, true);
    expect(await pinnedAccess(CURRENT, fn)).toBe("ok");
    expect(pins).toEqual([CURRENT]);
  });

  it("says property-switched when only the pin refused it", async () => {
    const { fn, pins } = check(true, false);
    expect(await pinnedAccess(CURRENT, fn)).toBe("property-switched");
    expect(pins).toEqual([CURRENT, {}]);
  });

  it("is a plain refusal for a target the user cannot reach at all", async () => {
    const { fn } = check(false, false);
    expect(await pinnedAccess(CURRENT, fn)).toBe("denied");
  });

  it("refuses with no current hotel, pinning the empty id authz rejects", async () => {
    const { fn, pins } = check(true, false);
    expect(await pinnedAccess({ currentPropertyId: "" }, fn)).toBe("property-switched");
    expect(pins[0]).toEqual({ currentPropertyId: "" });
  });
});
