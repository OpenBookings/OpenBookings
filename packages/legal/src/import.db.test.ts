import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import type { Client } from "pg";
import { describeWithDb } from "@openbookings/db/testing";
import { importLegalVersions, ImportMismatchError, type ImportEntry } from "./import";
import { byVersion, inForce, legalTexts, listVersions } from "./read";
import { beginLegalTest, draftVersion, legalTestDb } from "./testing";

const entry = (version: string, effectiveFrom: string, text = "Text"): ImportEntry => ({
  document: "terms",
  version,
  effectiveFrom,
  texts: [{ locale: "en", mdx: `export const title = "Terms";\n\n${text}\n`, inShort: ["Short"], status: "translated" }],
});

describeWithDb("importing published texts", () => {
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

  const mine = async () => (await listVersions(db, "terms")).filter((v) => v.version.startsWith("2000-")).map((v) => v.version);

  test("importing twice changes nothing", async () => {
    const entries = [entry("2000-01-01", "2000-01-01"), entry("2000-07-01", "2000-07-01")];
    expect(await importLegalVersions(db, entries)).toEqual({ added: ["terms@2000-01-01", "terms@2000-07-01"], unchanged: [] });
    const rows = async () => (await db.query("SELECT * FROM legal_published_versions ORDER BY version_id")).rows;
    const before = await rows();
    expect(await importLegalVersions(db, entries)).toEqual({ added: [], unchanged: ["terms@2000-01-01", "terms@2000-07-01"] });
    expect(await rows()).toEqual(before);
  });

  test("a version starts at midnight in Amsterdam and keeps what it had", async () => {
    await importLegalVersions(db, [entry("2000-01-01", "2000-01-01"), entry("2000-07-01", "2000-07-01")]);
    expect((await byVersion(db, "terms", "2000-01-01")).effectiveAt).toEqual(new Date("1999-12-31T23:00:00Z"));
    expect((await byVersion(db, "terms", "2000-07-01")).effectiveAt).toEqual(new Date("2000-06-30T22:00:00Z"));
    expect(await legalTexts(db, "terms", "2000-01-01")).toEqual([
      { locale: "en", title: "Terms", markdown: "Text\n", inShort: ["Short"], isAuthoritative: true, translationStatus: "translated" },
    ]);
  });

  test("an edited text stops the whole import and names the version", async () => {
    await importLegalVersions(db, [entry("2000-02-01", "2000-02-01")]);
    const edited = [entry("2000-01-01", "2000-01-01"), entry("2000-02-01", "2000-02-01", "Edited"), entry("2000-03-01", "2000-03-01")];
    const error = await importLegalVersions(db, edited).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ImportMismatchError);
    expect(error).toMatchObject({ versionId: "terms@2000-02-01" });
    expect(await mine()).toEqual(["2000-02-01"]);
  });

  test("another date or translation status is not the same version", async () => {
    const original = entry("2000-02-01", "2000-02-01");
    await importLegalVersions(db, [original]);
    await expect(importLegalVersions(db, [{ ...original, effectiveFrom: "2000-02-02" }])).rejects.toBeInstanceOf(ImportMismatchError);
    await expect(importLegalVersions(db, [{ ...original, texts: [{ ...original.texts[0]!, status: "draft" }] }])).rejects.toBeInstanceOf(ImportMismatchError);
  });

  test("a draft with the same number is not taken for the published version", async () => {
    await draftVersion(db, { document: "terms", version: "2000-01-01" });
    await expect(importLegalVersions(db, [entry("2000-01-01", "2000-01-01")])).rejects.toBeInstanceOf(ImportMismatchError);
  });

  test("of two versions on one date the later one is in force, also when it comes in a second run", async () => {
    const [first, second] = [entry("2000-01-01", "2000-01-01"), entry("2000-01-01.2", "2000-01-01")];
    const winner = async () => (await inForce(db, "terms", new Date("2000-01-02"))).version;
    await importLegalVersions(db, [first!, second!]);
    expect(await winner()).toBe("2000-01-01.2");
    await db.query("ROLLBACK");
    await beginLegalTest(db);
    await importLegalVersions(db, [first!]);
    expect(await winner()).toBe("2000-01-01");
    await importLegalVersions(db, [first!, second!]);
    expect(await winner()).toBe("2000-01-01.2");
  });

  test("outside a transaction it writes nothing", async () => {
    await db.query("ROLLBACK");
    await expect(importLegalVersions(db, [entry("2000-01-01", "2000-01-01")])).rejects.toThrow("transaction");
    await db.query("BEGIN");
  });
});
