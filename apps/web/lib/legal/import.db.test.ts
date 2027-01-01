/** Every published text, from its .mdx file into the database and back onto the page. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Client } from "pg";
import { describeWithDb } from "@openbookings/db/testing";
import { factProblems, inForce, legalTexts, listVersions, type LegalDocument } from "@openbookings/legal";
import { convertMdx, importLegalVersions } from "@openbookings/legal/import";
import { beginLegalTest, htmlFromDb, htmlFromMdx, legalTestDb } from "@openbookings/legal/testing";
import { LEGAL_DOCUMENTS } from "./documents";
import { legalImportEntries } from "./import-entries";

describeWithDb("the legal texts of this app, imported", () => {
  const entries = legalImportEntries();
  let db: Client;
  beforeAll(async () => {
    db = await legalTestDb();
    await beginLegalTest(db);
    await importLegalVersions(db, entries);
  });
  afterAll(async () => {
    await db.query("ROLLBACK");
    await db.end();
  });

  test("every registered version and language is imported", async () => {
    for (const doc of LEGAL_DOCUMENTS) {
      const imported = (await listVersions(db, doc.slug as LegalDocument)).map((v) => v.version);
      expect(imported).toEqual(doc.versions.map((v) => v.version));
    }
    expect(entries).toHaveLength(LEGAL_DOCUMENTS.flatMap((d) => d.versions).length);
    expect(entries.flatMap((e) => e.texts)).toHaveLength(LEGAL_DOCUMENTS.flatMap((d) => d.versions).flatMap((v) => Object.keys(v.locales)).length);
  });

  test("the newest registered version is the one in force", async () => {
    for (const doc of LEGAL_DOCUMENTS) expect((await inForce(db, doc.slug as LegalDocument)).version).toBe(doc.currentVersion);
  });

  test("every fact is stated in the text it belongs to", async () => {
    for (const { document, version, texts } of entries) {
      const listed = (await listVersions(db, document)).find((v) => v.version === version)!;
      const english = texts.find((t) => t.locale === "en")!;
      expect({ document, version, problems: factProblems(document, convertMdx(english.mdx).markdown, listed.facts) }).toEqual({ document, version, problems: [] });
    }
  });

  test("the page is the same from the file and from the database", async () => {
    for (const { document, version, texts } of entries) {
      const stored = await legalTexts(db, document, version);
      expect(stored.map((t) => t.locale).sort()).toEqual(texts.map((t) => t.locale).sort());
      for (const { locale, mdx, inShort, status } of texts) {
        const text = stored.find((t) => t.locale === locale)!;
        const fromFile = await htmlFromMdx(mdx, locale);
        // Not toEqual on the HTML: a difference would print two whole documents.
        expect({ document, version, locale, same: htmlFromDb(text.markdown, locale) === fromFile.html }).toEqual({ document, version, locale, same: true });
        expect(text).toMatchObject({ title: fromFile.title, inShort: [...inShort], translationStatus: status, isAuthoritative: locale === "en" });
      }
    }
  });
});
