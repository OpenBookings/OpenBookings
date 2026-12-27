import { beforeAll, describe, expect, test } from "bun:test";
import type { Payload } from "payload";
import { amsterdamToday } from "@/lib/in-force";
import { paragraph, testPayload } from "@/lib/testing";

const describeWithDb = process.env.DATABASE_URL ? describe : describe.skip;
const day = (offset: number) => amsterdamToday(new Date(Date.now() + offset * 24 * 60 * 60 * 1000));

describeWithDb("what the site gives the apps", () => {
  let payload: Payload;

  beforeAll(async () => {
    process.env.NEXT_PUBLIC_LEGAL_SITE_URL = "https://legal.example";
    process.env.NEXT_PUBLIC_BUSINESS_URL = "https://business.example";
    payload = await testPayload();
    const add = (version: string, effectiveFrom: string, state: "draft" | "published") =>
      // Straight into the table: a version can't be published with a date in the past.
      payload.db.create({
        collection: "versions",
        data: {
          document: "host-privacy", version, effectiveFrom, state, text: paragraph(`Text of ${version}`),
          keyNumbers: [{ id: crypto.randomUUID(), key: "hostSessionHours", value: 24 }], inShort: [{ id: crypto.randomUUID(), line: "One" }],
          publishedAt: state === "published" ? new Date().toISOString() : null,
        },
      });
    await add("1.0", day(-60), "published");
    await add("2.0", day(-1), "published");
    await add("3.0", day(20), "published");
    await add("4.0", day(-1), "draft");
  }, 60_000);

  test("current.json has the version in force and the upcoming ones, never a draft", async () => {
    const { GET } = await import("@/app/(site)/current.json/route");
    const file = await (await GET()).json();
    expect(file.terms).toEqual({ current: null, upcoming: [] });
    expect(file["host-privacy"].current).toEqual({
      version: "2.0",
      effectiveFrom: day(-1),
      url: "https://legal.example/host-privacy/v/2.0",
      copyUrl: "https://legal.example/host-privacy/v/2.0/copy.html",
      textUrl: "https://legal.example/host-privacy/v/2.0/text.md",
      inShort: ["One"],
      numbers: { hostSessionHours: 24 },
    });
    expect(file["host-privacy"].upcoming.map((v: { version: string }) => v.version)).toEqual(["3.0"]);
    expect(JSON.stringify(file)).not.toContain("4.0");
  });

  const params = (document: string, version: string) => ({ params: Promise.resolve({ document, version }) });

  test("only the business app may show the copy in a frame", async () => {
    const { GET } = await import("@/app/(site)/[document]/v/[version]/copy.html/route");
    const response = await GET(new Request("https://legal.example"), params("host-privacy", "1.0"));
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors https://business.example;");
    expect(await response.text()).toContain("Text of 1.0");
  });

  test("a draft, an unknown version and an unknown document are not there", async () => {
    const copy = await import("@/app/(site)/[document]/v/[version]/copy.html/route");
    const text = await import("@/app/(site)/[document]/v/[version]/text.md/route");
    for (const { GET } of [copy, text]) {
      for (const [document, version] of [["host-privacy", "4.0"], ["host-privacy", "9"], ["nothing", "1.0"]] as const) {
        expect((await GET(new Request("https://legal.example"), params(document, version))).status).toBe(404);
      }
    }
  });
});
