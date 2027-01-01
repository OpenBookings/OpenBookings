import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import type { Client } from "pg";
import { renderToStaticMarkup } from "react-dom/server";
import { describeWithDb } from "@openbookings/db/testing";
import { beginLegalTest, emptyLegalTables, legalTestDb, midnight, publish } from "@openbookings/legal/testing";
import { getCurrentVersion, getDocument } from "@/lib/legal/documents";
import { mockModules } from "@/lib/mock-modules";

class NotFound extends Error {}
let pool: { query: (...args: never[]) => unknown };
const realDb = { ...(await import("@openbookings/db")) };
await mockModules(import.meta.dir, {
  "@openbookings/db": () => ({ ...realDb, getPool: () => pool }),
  "next/navigation": () => ({
    notFound: () => {
      throw new NotFound();
    },
  }),
});
const { generateLegalMetadata, renderLegalPage } = await import("./LegalPage");

describeWithDb("the legal pages of the guest site", () => {
  // The text itself is MDX, which only Next compiles; a stub stands in.
  const entry = getCurrentVersion(getDocument("terms")!).locales.en!;
  const load = entry.load;
  let db: Client;
  beforeAll(async () => {
    entry.load = async () => ({ default: () => "Text from the repo", title: "Terms of Service" });
    db = await legalTestDb();
  });
  afterAll(async () => {
    entry.load = load;
    await db.end();
  });
  beforeEach(async () => {
    process.env.LEGAL_SOURCE = "terms";
    pool = db;
    await beginLegalTest(db);
    await publish(db, await midnight(db, -1), [{ document: "terms", version: "t1" }]);
    await publish(db, await midnight(db, 0), [{ document: "terms", version: "t2", texts: [{}, { locale: "nl", translationStatus: "draft" }] }]);
  });
  afterEach(async () => {
    delete process.env.LEGAL_SOURCE;
    await db.query("ROLLBACK");
  });

  const html = async (version?: string, locale = "en") => renderToStaticMarkup(await renderLegalPage({ locale, doc: "terms", version }));
  const failing = (message: string) => ({
    query: () => {
      throw new Error(message);
    },
  });

  test("without the setting a page reads the repo and asks the database nothing", async () => {
    delete process.env.LEGAL_SOURCE;
    pool = failing("the database was asked");
    expect(await html()).toContain("Text from the repo");
    expect(await generateLegalMetadata({ locale: "en", doc: "terms" })).toMatchObject({ title: "Terms of Service | OpenBookings", robots: undefined });
  });

  test("with the setting it shows the version in force, and any exact version", async () => {
    expect(await html()).toContain("Text of t2");
    expect(await html("t1")).toContain("Text of t1");
    await expect(html("t9")).rejects.toBeInstanceOf(NotFound);
    await expect(html(undefined, "de")).rejects.toBeInstanceOf(NotFound);
  });

  test("a new install says that there is no text yet", async () => {
    await emptyLegalTables(db);
    expect(await html()).toContain("No text has been published yet.");
    expect(await generateLegalMetadata({ locale: "en", doc: "terms" })).toMatchObject({ robots: { index: false } });
  });

  test("a failing database is an error, not an empty page or the repo's text", async () => {
    pool = failing("connection refused");
    await expect(html()).rejects.toThrow("connection refused");
    await expect(generateLegalMetadata({ locale: "en", doc: "terms" })).rejects.toThrow("connection refused");
  });

  test("only a reviewed text in force is for search engines", async () => {
    await publish(db, await midnight(db, 40), [{ document: "terms", version: "t3" }]);
    const meta = (version?: string, locale = "en") => generateLegalMetadata({ locale, doc: "terms", version });
    expect(await meta()).toMatchObject({ robots: undefined, alternates: { canonical: "/legal/en/terms", languages: { en: "/legal/en/terms", nl: "/legal/nl/terms" } } });
    expect((await meta()).other).toEqual({ "ob:document-version": "terms@t2/en" });
    for (const other of [await meta("t1"), await meta("t3"), await meta(undefined, "nl")]) {
      expect(other).toMatchObject({ robots: { index: false, follow: true }, alternates: { canonical: "/legal/en/terms" } });
    }
  });
});
