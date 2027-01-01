import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import type { Client } from "pg";
import { renderToStaticMarkup } from "react-dom/server";
import { describeWithDb } from "@openbookings/db/testing";
import { beginLegalTest, emptyLegalTables, legalTestDb, midnight, publish } from "../testing";
import { LegalVersionPage, loadLegalPage } from "./LegalVersionPage";

describeWithDb("a legal page from the database", () => {
  let db: Client;
  beforeAll(async () => {
    db = await legalTestDb();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    await beginLegalTest(db);
    await publish(db, await midnight(db, -1), [{ document: "terms", version: "t1" }]);
    await publish(db, await midnight(db, 0), [
      { document: "terms", version: "t2", texts: [{ title: "Terms" }, { locale: "nl", title: "Voorwaarden", markdown: "Nederlandse tekst", translationStatus: "draft" }] },
    ]);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const page = async (locale: "en" | "nl" | "fr", version?: string) => {
    const loaded = await loadLegalPage(db, "terms", locale, version);
    return renderToStaticMarkup(<LegalVersionPage page={loaded!} locale={locale} site={{ base: (l) => `/legal/${l}/terms`, backHref: "/" }} />);
  };

  test("without a version it is the one in force, with its languages and history", async () => {
    const html = await page("nl");
    expect(html).toContain("Nederlandse tekst");
    expect(html).toContain('href="/legal/en/terms"');
    expect(html).toContain('href="/legal/nl/terms/history"');
    expect(html).toContain("Niet-gecontroleerde vertaling");
    expect(html).not.toContain("Nieuwe versie");
  });

  test("a language the version lacks gives the text that counts", async () => {
    const loaded = await loadLegalPage(db, "terms", "fr");
    expect(loaded).toMatchObject({ text: { locale: "en" } });
  });

  test("an old version stays on its own address in every language, and links to the current one", async () => {
    const html = await page("en", "t1");
    expect(html).toContain("Text of t1");
    expect(html).toContain("Superseded version");
    expect(html).toContain('href="/legal/en/terms"');
  });

  test("an announced version shows on the current text, not on an old one", async () => {
    await publish(db, await midnight(db, 40), [{ document: "terms", version: "t3" }]);
    expect(await page("en")).toContain('href="/legal/en/terms/v/t3"');
    expect(await page("en")).toContain('href="/legal/en/terms/compare/t2...t3"');
    expect(await page("en", "t1")).not.toContain("t2...t3");
    expect(await page("en", "t3")).toContain("Not in force yet");
  });

  test("an unknown version is nothing; a new install has no text yet", async () => {
    expect(await loadLegalPage(db, "terms", "en", "t9")).toBeNull();
    await emptyLegalTables(db);
    expect(await loadLegalPage(db, "terms", "en", "t1")).toBeNull();
    expect(await page("en")).toContain("No text has been published yet.");
    expect(await page("nl")).toContain("Er is nog geen tekst gepubliceerd.");
  });

  test("a database that fails is an error, never an empty page", async () => {
    const broken = { query: () => Promise.reject(new Error("connection refused")) };
    await expect(loadLegalPage(broken, "terms", "en")).rejects.toThrow("connection refused");
    await expect(loadLegalPage(broken, "terms", "en", "t1")).rejects.toThrow("connection refused");
  });
});
