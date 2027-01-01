/** Every published text, from its .mdx file into the database and back onto the page. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Client } from "pg";
import { describeWithDb } from "@openbookings/db/testing";
import { factProblems, inForce, legalTexts, listVersions } from "@openbookings/legal";
import { convertMdx, importLegalVersions } from "@openbookings/legal/import";
import { beginLegalTest, htmlFromDb, htmlFromMdx, legalTestDb } from "@openbookings/legal/testing";
import { HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import { HOST_PRIVACY_VERSION } from "@openbookings/authz/host-privacy";
import { HOST_AGREEMENT_VERSIONS } from "./host-agreement";
import { HOST_PRIVACY_VERSIONS } from "./host-privacy";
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

  test("every registered version is imported", async () => {
    expect((await listVersions(db, "host-agreement")).map((v) => v.version)).toEqual(HOST_AGREEMENT_VERSIONS.map((v) => v.version));
    expect((await listVersions(db, "host-privacy")).map((v) => v.version)).toEqual(HOST_PRIVACY_VERSIONS.map((v) => v.version));
  });

  test("the version hosts accept now is the one in force", async () => {
    expect((await inForce(db, "host-agreement")).version).toBe(HOST_AGREEMENT_VERSION);
    expect((await inForce(db, "host-privacy")).version).toBe(HOST_PRIVACY_VERSION);
  });

  test("1.5 and 1.6 share a date, and 1.6 was the one in force", async () => {
    expect((await inForce(db, "host-agreement", new Date("2026-11-28"))).version).toBe("1.6");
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
