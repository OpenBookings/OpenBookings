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
const agreement = {
  history: (await import("./host-agreement/history/page")).default,
  compare: (await import("./host-agreement/compare/[range]/page")).default,
  raw: (await import("./host-agreement/v/[version]/raw/[format]/route")).GET,
};
const privacy = {
  history: (await import("./host-privacy/history/page")).default,
  compare: (await import("./host-privacy/compare/[range]/page")).default,
  raw: (await import("./host-privacy/v/[version]/raw/[format]/route")).GET,
};
const current = await import("./current.json/route");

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

  const range = (value: string) => ({ params: Promise.resolve({ range: value }) });
  const raw = (route: typeof agreement.raw, version: string, format: string) => route(new Request("http://x"), { params: Promise.resolve({ version, format }) });

  test("signed out, nothing of the agreement is read: also not its history, a comparison or a file", async () => {
    session = null;
    pool = {
      query: () => {
        throw new Error("the database was asked");
      },
    };
    await expect(agreement.history()).rejects.toBeInstanceOf(Redirect);
    for (const value of ["t1...t1", "t8...t9", "nonsense"]) await expect(agreement.compare(range(value))).rejects.toBeInstanceOf(Redirect);
    for (const [version, format] of [["t1", "md"], ["t1", "json"], ["t9", "md"]] as const) {
      const response = await raw(agreement.raw, version, format);
      expect(response.status).toBe(307);
      expect(response.headers.get("location")).toBe(`/login?redirect=${encodeURIComponent(`/legal/host-agreement/v/${version}.${format}`)}`);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });

  test("a signed-in host gets them, and no shared cache keeps them", async () => {
    expect(renderToStaticMarkup(await agreement.compare(range("t1...t1")))).toContain("No differences");
    await expect(agreement.compare(range("t1...t9"))).rejects.toBeInstanceOf(NotFound);
    const response = await raw(agreement.raw, "t1", "md");
    expect(await response.text()).toContain("Text of t1");
    expect(response.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
  });

  test("the privacy notice has them for everyone", async () => {
    session = null;
    expect(renderToStaticMarkup(await privacy.compare(range("t2...t2")))).toContain("No differences");
    await privacy.history();
    const response = await raw(privacy.raw, "t2", "json");
    expect(response.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  test("current.json is public, and holds only what is read from the database", async () => {
    session = null;
    const inForce = { version: "t2", effectiveAt: await midnight(db, 0) };
    expect(await (await current.GET()).json()).toMatchObject({ "host-agreement": { inForce: { version: "t1" } }, "host-privacy": { inForce, upcoming: null } });
    process.env.LEGAL_SOURCE = "host-privacy";
    expect(Object.keys(await (await current.GET()).json())).toEqual(["host-privacy"]);
    process.env.LEGAL_SOURCE = "repo";
    await expect(privacy.history()).rejects.toBeInstanceOf(NotFound);
    expect((await raw(privacy.raw, "t2", "md")).status).toBe(404);
  });
});
