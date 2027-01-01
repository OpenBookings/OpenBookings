import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import type { Client } from "pg";
import { renderToStaticMarkup } from "react-dom/server";
import { HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import { describeWithDb } from "@openbookings/db/testing";
import { beginLegalTest, emptyLegalTables, legalTestDb, midnight, publish } from "@openbookings/legal/testing";
import { getCurrentVersion, getDocument } from "@/lib/legal/documents";
import { mockModules } from "@/lib/mock-modules";

let db: Client;
const realDb = { ...(await import("@openbookings/db")) };
await mockModules(import.meta.dir, { "@openbookings/db": () => ({ ...realDb, getPool: () => db }) });
const Overview = (await import("./page")).default;

describeWithDb("the overview of legal texts", () => {
  beforeAll(async () => {
    db = await legalTestDb();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(() => beginLegalTest(db));
  afterEach(async () => {
    delete process.env.LEGAL_SOURCE;
    await db.query("ROLLBACK");
  });

  const rows = async () =>
    [...renderToStaticMarkup(await Overview()).matchAll(/<li.*?<\/li>/gs)].map(([row]) => ({ href: row.match(/href="([^"]+)"/)![1], text: row.replace(/<[^>]+>/g, " ") }));

  test("each document comes from its own source, with what is coming", async () => {
    process.env.LEGAL_SOURCE = "terms";
    await publish(db, await midnight(db, 0), [{ document: "terms", version: "t1" }]);
    await publish(db, await midnight(db, 40), [{ document: "terms", version: "t2" }]);
    const [terms, privacy, agreement, hostPrivacy] = await rows();
    expect(terms!.href).toBe("/legal/en/terms");
    expect(terms!.text).toContain("Version t1");
    expect(terms!.text).toContain("New version from");
    expect(privacy!.text).toContain(`Version ${getCurrentVersion(getDocument("privacy")!).version}`);
    expect(agreement!.href).toMatch(/^https?:\/\/.*\/legal\/host-agreement$/);
    expect(agreement!.text).toContain(`Version ${HOST_AGREEMENT_VERSION}`);
    expect(hostPrivacy!.href).toMatch(/\/legal\/host-privacy$/);
  });

  test("a new install has four rows and no text yet", async () => {
    process.env.LEGAL_SOURCE = "db";
    await emptyLegalTables(db);
    const all = await rows();
    expect(all).toHaveLength(4);
    for (const row of all) expect(row.text).toContain("No text has been published yet.");
  });
});
