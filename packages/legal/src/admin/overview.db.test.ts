import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import type { Client } from "pg";
import { describeWithDb } from "@openbookings/db/testing";
import { beginLegalTest, draftVersion, emptyLegalTables, legalTestDb, midnight, publish } from "../testing";
import { loadDraft } from "./drafts";
import { draftChanges, listReleases } from "./overview";

describeWithDb("what the admin console shows", () => {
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
    await db.query("GRANT USAGE ON SCHEMA public TO ob_admin_read");
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const section = (id: string, title: string, text: string) => `<Section id="${id}" title="${title}">\n\n${text}\n\n</Section>`;

  test("releases with their notices, newest first, without the imported ones; failed addresses by name", async () => {
    await publish(db, await midnight(db, -10), [{ document: "terms", version: "t1" }]);
    const release = await publish(db, await midnight(db, 40), [
      { document: "terms", version: "t2" },
      { document: "privacy", version: "p2" },
    ]);
    for (const [event, statuses] of [["announced", ["sent", "delivered", "failed"]], ["postponed", ["queued", "failed"]]] as const) {
      const { rows } = await db.query(`INSERT INTO legal_events (release_id, event, actor, reason, new_effective_at) VALUES ($1, $2, 'staff', 'test', $3) RETURNING id`, [release, event, await midnight(db, 40)]);
      for (const status of statuses) await db.query(`INSERT INTO legal_notices (event_id, email, documents, status) VALUES ($1, $2, '{terms}', $3)`, [rows[0].id, `${status}@example.test`, status]);
    }
    await db.query("SET LOCAL ROLE ob_admin_read");
    expect(await listReleases(db)).toEqual([
      {
        id: release,
        changeType: "material",
        status: "upcoming",
        effectiveAt: new Date(await midnight(db, 40)),
        versions: [
          { document: "privacy", version: "p2" },
          { document: "terms", version: "t2" },
        ],
        notices: { queued: 1, sent: 1, delivered: 1, failed: 2 },
        failed: ["failed@example.test"],
      },
    ]);
  });

  test("after a day without mail, the first hundred failed addresses", async () => {
    const release = await publish(db, await midnight(db, 40), [{ document: "terms", version: "t2" }]);
    const { rows } = await db.query(`INSERT INTO legal_events (release_id, event, actor, reason, new_effective_at) VALUES ($1, 'announced', 'staff', 'test', $2) RETURNING id`, [release, await midnight(db, 40)]);
    await db.query(`INSERT INTO legal_notices (event_id, email, documents, status) SELECT $1, n || '@example.test', '{terms}', 'failed' FROM generate_series(1, 150) n`, [rows[0].id]);
    const [shown] = await listReleases(db);
    expect([shown!.notices.failed, shown!.failed.length]).toEqual([150, 100]);
  });

  test("what a draft changes: its sections per language, and its facts", async () => {
    await publish(db, await midnight(db, -10), [
      { document: "terms", version: "t1", facts: { reviewOpensHours: 24 }, texts: [{ markdown: `${section("a", "A", "One 24 hours")}\n\n${section("b", "B", "Same")}` }, { locale: "nl", markdown: section("a", "A", "Een") }] },
    ]);
    const id = await draftVersion(db, {
      document: "terms",
      version: "t2",
      facts: { reviewOpensHours: 48 },
      texts: [{ title: "New title", inShort: ["After 48 hours"], markdown: `${section("a", "A", "One 48 hours")}\n\n${section("b", "B", "Same")}` }, { locale: "nl", markdown: section("a", "A", "Een") }],
    });
    await db.query("SET LOCAL ROLE ob_admin_read");
    const changes = await draftChanges(db, (await loadDraft(db, id))!);
    expect(changes.from).toBe("t1");
    expect(changes.texts.map((t) => [t.locale, t.sections.map((s) => s.id)])).toEqual([["en", ["a"]], ["nl", []]]);
    expect(changes.texts.map((t) => [t.title, t.inShort])).toEqual([
      [{ from: "Title", to: "New title" }, { from: [], to: ["After 48 hours"] }],
      [null, null],
    ]);
    expect(changes.facts).toEqual([{ key: "reviewOpensHours", from: 24, to: 48 }]);
  });
});
