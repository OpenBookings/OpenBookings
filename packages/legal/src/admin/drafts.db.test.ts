import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import type { Client } from "pg";
import { describeWithDb } from "@openbookings/db/testing";
import { beginLegalTest, draftVersion, emptyLegalTables, legalTestDb, midnight, publish } from "../testing";
import { tidyDraft } from "./text";
import { deleteDraft, listDrafts, loadDraft, saveDraft, startDraft, type Draft } from "./drafts";

const body = (text: string) => `<Section id="a" title="A">\n\n${text}\n\n</Section>`;

describeWithDb("drafts", () => {
  let db: Client;
  beforeAll(async () => {
    db = await legalTestDb();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    await beginLegalTest(db);
    await emptyLegalTables(db);
    await publish(db, await midnight(db, 0), [
      { document: "terms", version: "2026-12-18", facts: { reviewWindowDays: 30 }, summary: "Old.", texts: [{ markdown: body("30 days"), inShort: ["Short"] }, { locale: "nl", markdown: body("30 dagen"), translationStatus: "draft" }] },
    ]);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const start = async () => (await loadDraft(db, await startDraft(db, "terms")))!;
  const changed = (draft: Draft, markdown: string): Draft => ({ ...draft, texts: draft.texts.map((t) => (t.locale === "en" ? { ...t, markdown } : t)) });

  test("starts as a copy of the version in force, in every language, without its summary", async () => {
    const draft = await start();
    expect(draft).toMatchObject({ document: "terms", summary: null, facts: { reviewWindowDays: 30 }, revision: 1 });
    expect(draft.version).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(draft.texts.map((t) => [t.locale, t.markdown, t.inShort, t.translationStatus, t.isAuthoritative])).toEqual([
      ["en", body("30 days"), ["Short"], "translated", true],
      ["nl", body("30 dagen"), [], "draft", false],
    ]);
    expect(await listDrafts(db)).toEqual([{ id: draft.id, document: "terms", version: draft.version }]);
  });

  test("gets a free name: the next minor version, or the day a release could be", async () => {
    await publish(db, await midnight(db, 0), [{ document: "host-agreement", version: "1.12" }]);
    const name = async (document: "host-agreement" | "terms") => (await loadDraft(db, await startDraft(db, document)))!.version;
    expect(await name("host-agreement")).toBe("1.13");
    expect(await name("host-agreement")).toBe("1.14");
    const first = await name("terms");
    expect(first).toBe((await db.query(`SELECT to_char((now() AT TIME ZONE 'Europe/Amsterdam')::date + 31, 'YYYY-MM-DD') AS day`)).rows[0].day);
    expect(await name("terms")).toBe(`${first}.2`);
  });

  test("saves, placeholders included", async () => {
    const draft = await start();
    const next = changed({ ...draft, version: "2027-03-01", summary: " Reviews stay open longer. ", facts: { reviewWindowDays: 60 } }, body("{{facts.reviewWindowDays}} days"));
    expect(await saveDraft(db, next)).toEqual([]);
    const saved = (await loadDraft(db, draft.id))!;
    expect(saved).toMatchObject({ version: "2027-03-01", summary: "Reviews stay open longer.", facts: { reviewWindowDays: 60 }, revision: 2 });
    expect(saved.texts[0]!.markdown).toBe(body("{{facts.reviewWindowDays}} days"));
    await saveDraft(db, { ...saved, texts: saved.texts.map((t) => ({ ...t, inShort: ["One ", "", " Two"] })) });
    expect((await loadDraft(db, draft.id))!.texts[0]!.inShort).toEqual(["One", "Two"]);
  });

  test("the editor shows what was saved: tidyDraft gives exactly what comes back", async () => {
    const draft = await start();
    const typed: Draft = { ...draft, summary: "  ", texts: draft.texts.map((t) => ({ ...t, title: ` ${t.title} `, markdown: t.markdown.replaceAll("\n", "\r\n"), inShort: ["One ", "", " Two"] })) };
    expect(await saveDraft(db, typed)).toEqual([]);
    expect(await loadDraft(db, draft.id)).toEqual({ ...tidyDraft(typed), revision: draft.revision + 1 });
  });

  test("what is refused leaves the draft as it was", async () => {
    await draftVersion(db, { document: "terms", version: "taken" });
    const draft = await start();
    const refused: [Draft, RegExp][] = [
      [changed(draft, "<Oops>x</Oops>"), /^English: Line 1: <Oops>/],
      [changed(draft, body("{{facts.nope}}")), /^English: Line 3: \{\{facts\.nope\}\} is not a fact/],
      [{ ...draft, facts: { reviewWindowDays: -1 } }, /whole number/],
      [{ ...draft, facts: { commissionPercent: 4.5 } }, /does not belong in terms/],
      [{ ...draft, version: "../x" }, /name/],
      [{ ...draft, version: "taken" }, /already a version/],
      [{ ...draft, texts: draft.texts.slice(0, 1) }, /languages/],
      [{ ...draft, texts: draft.texts.map((t) => ({ ...t, title: " " })) }, /title/],
    ];
    for (const [bad, why] of refused) {
      expect((await saveDraft(db, bad)).join("\n")).toMatch(why);
      expect(await loadDraft(db, draft.id)).toEqual(draft);
    }
  });

  test("two people can't overwrite each other", async () => {
    const draft = await start();
    expect(await saveDraft(db, changed(draft, body("First")))).toEqual([]);
    expect(await saveDraft(db, changed(draft, body("Second")))).toEqual(["Someone saved this draft after you opened it. Copy your text and reload."]);
    expect((await loadDraft(db, draft.id))!.texts[0]!.markdown).toBe(body("First"));
    expect(await deleteDraft(db, draft.id, draft.revision)).toBe(false);
    expect(await deleteDraft(db, draft.id, draft.revision + 1)).toBe(true);
  });

  test("a published version is no draft: it can't be loaded, saved or deleted as one", async () => {
    const draft = await start();
    const { rows } = await db.query("SELECT id FROM legal_versions WHERE release_id IS NOT NULL");
    const published = { ...draft, id: rows[0].id as string };
    expect(await loadDraft(db, published.id)).toBeNull();
    expect(await saveDraft(db, published)).toEqual(["This draft is gone, or already announced."]);
    expect(await deleteDraft(db, published.id, 1)).toBe(false);
    expect(await deleteDraft(db, draft.id, 1)).toBe(true);
    expect(await loadDraft(db, draft.id)).toBeNull();
    expect(await loadDraft(db, "not-an-id")).toBeNull();
  });
});
