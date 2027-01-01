import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import type { Client } from "pg";
import { renderToStaticMarkup } from "react-dom/server";
import { describeWithDb } from "@openbookings/db/testing";
import type { LegalLocale } from "../types";
import { beginLegalTest, legalTestDb, midnight, publish } from "../testing";
import { LegalComparePage, loadLegalComparison } from "./LegalCompare";
import { LegalHistoryPage } from "./LegalHistory";
import { LegalVersionPage, loadLegalPage } from "./LegalVersionPage";

const site = { base: (l: LegalLocale) => `/legal/${l}/terms`, backHref: "/" };
const section = (id: string, title: string, number: string) => `<Section id="${id}" number="${number}" title="${title}">\n\nText\n\n</Section>\n\n`;

describeWithDb("comparing and listing versions", () => {
  let db: Client;
  beforeAll(async () => {
    db = await legalTestDb();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    await beginLegalTest(db);
    await publish(db, await midnight(db, -2), [
      { document: "terms", version: "t1", texts: [{ markdown: section("fees", "Fees", "1") }, { locale: "nl", translationStatus: "draft" }] },
    ]);
    await publish(db, await midnight(db, -1), [
      { document: "terms", version: "t2", summary: "We renamed fees.", texts: [{ markdown: section("new", "New", "1") + section("fees", "Costs", "2") }, { locale: "nl" }] },
    ]);
    await publish(db, await midnight(db, 0), [{ document: "terms", version: "t3", summary: "Third.", texts: [{ title: "Terms" }] }]);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const compare = async (range: string, locale: LegalLocale = "en") =>
    renderToStaticMarkup(<LegalComparePage comparison={(await loadLegalComparison(db, "terms", locale, range))!} site={site} />);

  test("a comparison with an unreviewed translation says so, and links to the texts that count", async () => {
    const html = await compare("t1...t2", "nl");
    expect(html).toContain("Niet-gecontroleerde vertaling");
    expect(html).toContain('href="/legal/en/terms/compare/t1...t2"');
    expect(await compare("t1...t2")).not.toContain("Unreviewed");
  });

  test("a heading is the title alone, without the labels beside it", async () => {
    const html = await compare("t1...t2");
    const headings = [...html.matchAll(/data-toc="([^"]*)"/g)].map((m) => m[1]);
    expect(headings).toEqual(["1. New", "2. Costs"]);
    expect(html).toContain("Added");
    expect(html).toContain("Renumbered (1 → 2)");
    for (const [, heading] of html.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)) expect(heading).not.toMatch(/Renumbered|>Added</);
  });

  test("the summary is shown only for what it describes: a version against the one before it", async () => {
    expect(await compare("t1...t2")).toContain("We renamed fees.");
    for (const range of ["t2...t1", "t1...t3", "t3...t3"]) expect(await compare(range)).not.toMatch(/We renamed fees|Third/);
  });

  test("a version that never took effect has no effective date, and it and an upcoming one link to the text in force", async () => {
    await publish(db, await midnight(db, 40), [{ document: "terms", version: "t4" }]);
    const show = async () => renderToStaticMarkup(<LegalVersionPage page={(await loadLegalPage(db, "terms", "en", "t4"))!} locale="en" site={site} />);
    expect(await show()).toMatch(/Not in force yet[\s\S]*href="\/legal\/en\/terms"/);
    await db.query("UPDATE legal_releases SET status = 'withdrawn' WHERE effective_at = $1", [await midnight(db, 40)]);
    expect(await show()).toMatch(/never took effect[\s\S]*href="\/legal\/en\/terms"/);
    expect(await show()).not.toContain("Effective:");
  });

  test("the history in a language the current version lacks is in the language that counts", async () => {
    const html = renderToStaticMarkup(await LegalHistoryPage({ db, document: "terms", locale: "nl", site }));
    expect(html).toContain('lang="en-GB"');
    expect(html).toContain("All versions");
  });
});
