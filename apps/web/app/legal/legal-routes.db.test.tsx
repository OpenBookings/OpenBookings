import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import type { Client } from "pg";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describeWithDb } from "@openbookings/db/testing";
import { beginLegalTest, emptyLegalTables, legalTestDb, midnight, publish } from "@openbookings/legal/testing";
import { mockModules } from "@/lib/mock-modules";

class NotFound extends Error {}
let db: Client;
const realDb = { ...(await import("@openbookings/db")) };
await mockModules(import.meta.dir, {
  "@openbookings/db": () => ({ ...realDb, getPool: () => db }),
  "next/navigation": () => ({
    notFound: () => {
      throw new NotFound();
    },
  }),
});
const history = (await import("./[locale]/[doc]/history/page")).default;
const compare = (await import("./[locale]/[doc]/compare/[range]/page")).default;
const raw = await import("./[locale]/[doc]/v/[version]/raw/[format]/route");
const current = await import("./current.json/route");

/** An async server component, awaited the way the server would. */
const render = async (element: ReactElement) => {
  const { type, props } = element as ReactElement<object, (props: object) => Promise<ReactElement>>;
  return renderToStaticMarkup(await type(props));
};

describeWithDb("history, compare and plain text on the guest site", () => {
  beforeAll(async () => {
    db = await legalTestDb();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    process.env.LEGAL_SOURCE = "terms";
    await beginLegalTest(db);
    await publish(db, await midnight(db, -1), [{ document: "terms", version: "t1" }]);
    await publish(db, await midnight(db, 0), [{ document: "terms", version: "t2", texts: [{}, { locale: "nl", markdown: "Nederlandse tekst" }] }]);
    await publish(db, await midnight(db, 40), [{ document: "terms", version: "t3" }], { changeType: "material" });
  });
  afterEach(async () => {
    delete process.env.LEGAL_SOURCE;
    await db.query("ROLLBACK");
  });

  const terms = { locale: "en", doc: "terms" };
  const showHistory = async (params = terms) => render((await history({ params: Promise.resolve(params) })) as ReactElement);
  const showCompare = async (range: string, locale = "en") =>
    renderToStaticMarkup((await compare({ params: Promise.resolve({ ...terms, locale, range }) })) as ReactElement);
  const get = (version: string, format: string, params = terms) => raw.GET(new Request("http://x"), { params: Promise.resolve({ ...params, version, format }) });

  test("the history lists every version with its state, and what changed since the one before", async () => {
    const html = await showHistory();
    expect(html.indexOf("/v/t3")).toBeLessThan(html.indexOf("/v/t2"));
    expect(html).toContain("Not in force yet");
    expect(html).toContain("Material");
    expect(html).toContain('href="/legal/en/terms/compare/t2...t3"');
    expect(html).toContain('href="/legal/en/terms/compare/t1...t2"');
    expect(await showHistory({ locale: "nl", doc: "terms" })).toContain("Alle versies");
  });

  test("compare takes two exact versions, in either order", async () => {
    expect(await showCompare("t1...t2")).toContain("<del");
    expect(await showCompare("t2...t1")).toContain("<ins");
    expect(await showCompare("t2...t2")).toContain("No differences");
    for (const range of ["t1...t9", "t1..t2", "...t2", "t1...", "t1...t2...t3"]) await expect(showCompare(range)).rejects.toBeInstanceOf(NotFound);
  });

  test("in a language one of the two lacks, compare shows the texts that count", async () => {
    expect(await showCompare("t1...t2", "nl")).toContain("What changed");
  });

  test("a version as Markdown and as facts, kept for good", async () => {
    const md = await get("t2", "md", { locale: "nl", doc: "terms" });
    expect(await md.text()).toBe("Nederlandse tekst");
    expect(md.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(md.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(md.headers.get("x-robots-tag")).toBe("noindex");
    const json = await get("t2", "json");
    expect(await json.json()).toMatchObject({ document: "terms", version: "t2", facts: expect.anything(), contentHash: expect.stringMatching(/^v1:/) });
  });

  test("what doesn't exist is a 404 that nobody keeps", async () => {
    const missing = [await get("t9", "md"), await get("a\0b", "md"), await get("t9", "json"), await get("t2", "xml"), await get("t1", "md", { locale: "nl", doc: "terms" }), await get("t1", "md", { locale: "en", doc: "privacy" })];
    for (const response of missing) {
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });

  test("a document on the repo has no history, no compare and no place in current.json", async () => {
    delete process.env.LEGAL_SOURCE;
    await expect(showHistory()).rejects.toBeInstanceOf(NotFound);
    await expect(showCompare("t1...t2")).rejects.toBeInstanceOf(NotFound);
    expect(await (await current.GET()).json()).toEqual({});
  });

  test("current.json says what is in force and what is coming, and is never kept", async () => {
    const response = await current.GET();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      terms: { inForce: { version: "t2", effectiveAt: await midnight(db, 0) }, upcoming: { version: "t3", effectiveAt: await midnight(db, 40) } },
    });
  });

  test("a new install: no history yet, and current.json with nothing in force", async () => {
    await emptyLegalTables(db);
    expect(await showHistory()).toContain("No text has been published yet.");
    const response = await current.GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ terms: { inForce: null, upcoming: null } });
  });
});
