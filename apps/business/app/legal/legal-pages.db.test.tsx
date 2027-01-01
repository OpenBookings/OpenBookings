import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import type { Client } from "pg";
import { renderToStaticMarkup } from "react-dom/server";
import { describeWithDb } from "@openbookings/db/testing";
import { beginLegalTest, emptyLegalTables, legalTestDb, midnight, publish } from "@openbookings/legal/testing";
import { mockModules } from "@/lib/mock-modules";

class Redirect extends Error {}
class NotFound extends Error {}
let session: { user: { id: string } } | null = null;
let pool: { query: (...args: never[]) => unknown };
const realDb = { ...(await import("@openbookings/db")) };
await mockModules(
  import.meta.dir,
  {
    "@openbookings/db": () => ({ ...realDb, getPool: () => pool }),
    "next/navigation": () => ({
      redirect: (to: string) => {
        throw new Redirect(to);
      },
      notFound: () => {
        throw new NotFound();
      },
    }),
    "@/lib/auth": () => ({ getServerSession: async () => session }),
  },
  ["@/lib/auth"],
);
const { renderHostAgreement } = await import("./host-agreement/_lib/render");
const { renderHostPrivacy } = await import("./host-privacy/_lib/render");

describeWithDb("the host documents from the database", () => {
  let db: Client;
  beforeAll(async () => {
    db = await legalTestDb();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    process.env.LEGAL_SOURCE = "db";
    session = { user: { id: "host-1" } };
    pool = db;
    await beginLegalTest(db);
    await publish(db, await midnight(db, 0), [
      { document: "host-agreement", version: "t1" },
      { document: "host-privacy", version: "t2" },
    ]);
  });
  afterEach(async () => {
    delete process.env.LEGAL_SOURCE;
    await db.query("ROLLBACK");
  });

  test("a signed-in host reads the agreement in force", async () => {
    expect(renderToStaticMarkup(await renderHostAgreement(undefined, "/x"))).toContain("Text of t1");
    await expect(renderHostAgreement("t9", "/x")).rejects.toBeInstanceOf(NotFound);
  });

  test("signed out, the agreement goes to sign-in before anything is read", async () => {
    session = null;
    pool = {
      query: () => {
        throw new Error("the database was asked");
      },
    };
    for (const version of [undefined, "t1", "t9"]) await expect(renderHostAgreement(version, "/x")).rejects.toBeInstanceOf(Redirect);
    process.env.LEGAL_SOURCE = "typo";
    await expect(renderHostAgreement(undefined, "/x")).rejects.toBeInstanceOf(Redirect);
  });

  test("anyone reads the privacy notice", async () => {
    session = null;
    expect(renderToStaticMarkup(await renderHostPrivacy())).toContain("Text of t2");
  });

  test("a new install has no text yet; a failing database is an error", async () => {
    await emptyLegalTables(db);
    expect(renderToStaticMarkup(await renderHostPrivacy())).toContain("No text has been published yet.");
    pool = { query: () => Promise.reject(new Error("connection refused")) };
    await expect(renderHostPrivacy()).rejects.toThrow("connection refused");
    await expect(renderHostAgreement(undefined, "/x")).rejects.toThrow("connection refused");
  });
});
