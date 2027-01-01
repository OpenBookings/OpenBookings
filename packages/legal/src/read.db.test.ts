import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { POLICY_VERSION, type PolicyVersion } from "@openbookings/pricing";
import type { Client } from "pg";
import { describeWithDb } from "@openbookings/db/testing";
import { contentHash } from "./hash";
import { byVersion, inForce, inForceOf, legalTexts, listVersions, policyInForce, upcoming } from "./read";
import { beginLegalTest, draftVersion, emptyLegalTables, legalTestDb, publish } from "./testing";
import { NoLegalVersionError } from "./types";

// Dates from before the first real version, and far ahead: the database may hold the imported texts too.
const WINTER = "2020-01-31T23:00:00Z"; // 1 February 2020, 00:00 in Amsterdam
const SUMMER = "2020-06-30T22:00:00Z"; // 1 July 2020, 00:00 in Amsterdam
const AHEAD = "2100-01-31T23:00:00Z";
const second = (instant: string, by: number) => new Date(Date.parse(instant) + by * 1000);

describeWithDb("the version in force", () => {
  let db: Client;
  beforeAll(async () => {
    db = await legalTestDb();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(() => beginLegalTest(db));
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const nameAt = async (at: Date) => (await inForce(db, "terms", at)).version;
  const listedAt = async (at: Date) =>
    (await listVersions(db, "terms", at)).filter((v) => v.status === "in_force").map((v) => v.version);

  test("changes at midnight in Amsterdam, in winter and in summer", async () => {
    await publish(db, "2019-12-31T23:00:00Z", [{ document: "terms", version: "t1" }]);
    await publish(db, WINTER, [{ document: "terms", version: "t2" }]);
    await publish(db, SUMMER, [{ document: "terms", version: "t3" }]);
    expect(await nameAt(second(WINTER, -1))).toBe("t1");
    expect(await nameAt(second(WINTER, 0))).toBe("t2");
    expect(await nameAt(second(WINTER, 1))).toBe("t2");
    expect(await nameAt(second(SUMMER, -1))).toBe("t2");
    expect(await nameAt(second(SUMMER, 1))).toBe("t3");
  });

  test("the list marks the same version in force, around midnight and with equal dates", async () => {
    await publish(db, WINTER, [{ document: "terms", version: "t1" }], { announcedAt: "2020-01-31T22:00:00Z" });
    await publish(db, WINTER, [{ document: "terms", version: "t2" }], { announcedAt: "2020-01-31T22:00:01Z" });
    await publish(db, SUMMER, [{ document: "terms", version: "t3" }]);
    for (const at of [second(WINTER, 1), second(SUMMER, -1), second(SUMMER, 1)]) expect(await listedAt(at)).toEqual([await nameAt(at)]);
    expect(await nameAt(second(WINTER, 1))).toBe("t2");
    expect(await listedAt(second(WINTER, -1))).toEqual([]);
    expect((await listVersions(db, "terms", second(SUMMER, -1))).filter((v) => v.version.startsWith("t")).map((v) => [v.version, v.status])).toEqual([
      ["t3", "upcoming"],
      ["t2", "in_force"],
      ["t1", "replaced"],
    ]);
  });

  test("several documents at once, all at the same moment", async () => {
    await emptyLegalTables(db);
    await publish(db, WINTER, [{ document: "terms", version: "t1" }, { document: "host-agreement", version: "h1" }]);
    await publish(db, SUMMER, [{ document: "host-agreement", version: "h2", facts: { commissionPercent: 5 } }]);
    const names = async (at?: Date) => [...(await inForceOf(db, ["terms", "host-agreement"], at))].map(([d, v]) => [d, v.version]).sort();
    expect(await names(second(SUMMER, -1))).toEqual([["host-agreement", "h1"], ["terms", "t1"]]);
    expect(await names()).toEqual([["host-agreement", "h2"], ["terms", "t1"]]);
    expect((await inForceOf(db, ["host-agreement"])).get("host-agreement")).toEqual(await inForce(db, "host-agreement"));
    expect(await inForceOf(db, [])).toEqual(new Map());
    expect(inForceOf(db, ["terms", "privacy"])).rejects.toThrow(new NoLegalVersionError("privacy", null));
  });

  test("a withdrawn version is never in force or upcoming, but can still be read", async () => {
    const release = await publish(db, AHEAD, [{ document: "terms", version: "t1", summary: "What changed" }]);
    expect((await upcoming(db, "terms"))?.version).toBe("t1");
    await db.query(`UPDATE legal_releases SET status = 'withdrawn' WHERE id = $1`, [release]);
    expect(await upcoming(db, "terms")).toBeNull();
    await expect(inForce(db, "terms", new Date("2000-01-01"))).rejects.toBeInstanceOf(NoLegalVersionError);
    expect((await byVersion(db, "terms", "t1")).version).toBe("t1");
    const listed = (await listVersions(db, "terms", second(AHEAD, 1))).find((v) => v.version === "t1");
    expect(listed).toMatchObject({ status: "withdrawn", summary: "What changed", changeType: "material" });
  });

  test("no version is an error that names it, never another version", async () => {
    await publish(db, WINTER, [{ document: "terms", version: "t1" }]);
    await expect(byVersion(db, "terms", "t9")).rejects.toMatchObject({ name: "NoLegalVersionError", document: "terms", version: "t9" });
    await expect(byVersion(db, "privacy", "t1")).rejects.toBeInstanceOf(NoLegalVersionError);
    await expect(inForce(db, "terms", new Date("2000-01-01"))).rejects.toMatchObject({ document: "terms", version: null });
    await expect(legalTexts(db, "terms", "t9")).rejects.toBeInstanceOf(NoLegalVersionError);
  });

  test("a draft is not found by any function", async () => {
    await draftVersion(db, { document: "terms", version: "t1" });
    await expect(byVersion(db, "terms", "t1")).rejects.toBeInstanceOf(NoLegalVersionError);
    await expect(legalTexts(db, "terms", "t1")).rejects.toBeInstanceOf(NoLegalVersionError);
    expect((await listVersions(db, "terms")).map((v) => v.version)).not.toContain("t1");
  });

  test("a database error is passed on, not turned into a missing version", async () => {
    const broken = { query: async () => Promise.reject(new Error("connection refused")) };
    for (const read of [inForce, upcoming, listVersions]) await expect(read(broken, "terms")).rejects.toThrow("connection refused");
    for (const read of [byVersion, legalTexts]) await expect(read(broken, "terms", "1")).rejects.toThrow("connection refused");
  });

  test("the texts come back English first, and hash to what was stored", async () => {
    const facts = { reviewWindowDays: 14, commissionPercent: 4.5, cancellationPolicy: "annex-b-2026-12-18-rev4" as const };
    await publish(db, WINTER, [{ document: "terms", version: "t1", facts, texts: [{ locale: "nl", title: "Voorwaarden", translationStatus: "draft" }, { locale: "en", inShort: ["One", "Two"] }] }]);
    const version = await byVersion(db, "terms", "t1");
    const texts = await legalTexts(db, "terms", "t1");
    expect(texts.map((t) => t.locale)).toEqual(["en", "nl"]);
    expect(texts[0]).toMatchObject({ inShort: ["One", "Two"], isAuthoritative: true, translationStatus: "translated" });
    expect(version.effectiveAt).toEqual(new Date(WINTER));
    expect(version.facts).toEqual(facts);
    expect(contentHash({ document: "terms", version: "t1", facts: version.facts, texts })).toBe(version.contentHash);
  });

  test("the Host Agreement in force names the cancellation rules, and nothing is guessed", async () => {
    await emptyLegalTables(db);
    const source = process.env.LEGAL_SOURCE;
    const agreement = (version: string, at: string, rules?: string) =>
      publish(db, at, [{ document: "host-agreement", version, facts: rules ? { cancellationPolicy: rules as PolicyVersion } : {} }]);
    try {
      process.env.LEGAL_SOURCE = "repo";
      expect(await policyInForce(db)).toBe(POLICY_VERSION);
      process.env.LEGAL_SOURCE = "db";
      expect(policyInForce(db)).rejects.toThrow(NoLegalVersionError);
      await agreement("h1", WINTER, "annex-b-2026-10-30-rev3");
      await agreement("h9", AHEAD, POLICY_VERSION);
      expect(await policyInForce(db)).toBe("annex-b-2026-10-30-rev3");
      await agreement("h2", SUMMER, "annex-b-2099-rev9");
      expect(policyInForce(db)).rejects.toThrow('Unknown policy version "annex-b-2099-rev9"');
      await agreement("h3", "2020-07-31T22:00:00Z");
      expect(policyInForce(db)).rejects.toThrow("host-agreement h3 names no cancellation rules");
    } finally {
      if (source === undefined) delete process.env.LEGAL_SOURCE;
      else process.env.LEGAL_SOURCE = source;
    }
  });
});
