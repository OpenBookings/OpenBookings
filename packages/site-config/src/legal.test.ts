import { describe, expect, test } from "bun:test";
import { currentLegal, legalUrl, type CurrentLegalFile, type PublishedLegal } from "./legal";

const SITE = { NEXT_PUBLIC_LEGAL_SITE_URL: "https://legal.example/" };

const published = (slug: string): PublishedLegal => {
  const url = `https://legal.example/${slug}/v/2.0`;
  return { version: "2.0", effectiveFrom: "2027-01-01", url, copyUrl: `${url}/copy.html`, textUrl: `${url}/text`, inShort: ["One"], numbers: {} };
};
const file: CurrentLegalFile = {
  terms: { current: null, upcoming: [published("terms")] },
  privacy: { current: published("privacy"), upcoming: [] },
  "host-agreement": { current: published("host-agreement"), upcoming: [] },
  "host-privacy": { current: published("host-privacy"), upcoming: [] },
};

function answers(body: unknown, status = 200) {
  const asked: string[] = [];
  const fetch = (async (url: string) => {
    asked.push(url);
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, asked };
}

describe("the legal text in force", () => {
  test("comes from the legal site", async () => {
    const { fetch, asked } = answers(file);
    expect(await currentLegal("host-agreement", { env: SITE, fetch })).toEqual({
      docId: "host-agreement@2.0",
      version: "2.0",
      url: "https://legal.example/host-agreement/v/2.0",
      copyUrl: "https://legal.example/host-agreement/v/2.0/copy.html",
      textUrl: "https://legal.example/host-agreement/v/2.0/text",
      inShort: ["One"],
    });
    expect(asked).toEqual(["https://legal.example/current.json"]);
  });

  // Consent records are read back by these prefixes (@openbookings/analytics/consent-versions).
  test("the policies keep the ids their consent records use", async () => {
    const { fetch } = answers(file);
    expect((await currentLegal("privacy", { env: SITE, fetch }))?.docId).toBe("privacy@2.0/en");
    expect((await currentLegal("host-privacy", { env: SITE, fetch }))?.docId).toBe("host-privacy@2.0/en");
  });

  test("there is none before the first version's date", async () => {
    expect(await currentLegal("terms", { env: SITE, ...answers(file) })).toBeNull();
  });

  test("an operator's own document wins, and nothing is asked", async () => {
    const { fetch, asked } = answers(file);
    const env = { ...SITE, HOST_AGREEMENT_URL: "https://hotel.example/agreement", NEXT_PUBLIC_HOST_AGREEMENT_VERSION: "3" };
    expect(await currentLegal("host-agreement", { env, fetch })).toEqual({
      docId: "operator-host-agreement@3", version: "3", url: "https://hotel.example/agreement", copyUrl: null, textUrl: null, inShort: [],
    });
    expect((await currentLegal("privacy", { env: { NEXT_PUBLIC_PRIVACY_URL: "https://hotel.example/p" }, fetch }))?.docId).toBe("privacy@operator");
    expect(asked).toEqual([]);
  });

  test("without a version of their own, an operator's agreement is version 1", async () => {
    const found = await currentLegal("host-agreement", { env: { HOST_AGREEMENT_URL: "https://hotel.example/a" } });
    expect(found?.docId).toBe("operator-host-agreement@1");
  });

  test("with nothing set there is no document, and nothing is asked", async () => {
    const { fetch, asked } = answers(file);
    expect(await currentLegal("terms", { env: {}, fetch })).toBeNull();
    expect(legalUrl("terms", {})).toBeNull();
    expect(asked).toEqual([]);
  });

  test("a failed or malformed answer gives none, and doesn't throw", async () => {
    for (const { fetch } of [answers("down", 503), answers("<html>"), answers({}), answers([]), answers({ privacy: { current: { version: 2 } } })]) {
      expect(await currentLegal("privacy", { env: SITE, fetch })).toBeNull();
    }
    const offline = (async () => {
      throw new Error("offline");
    }) as unknown as typeof globalThis.fetch;
    expect(await currentLegal("privacy", { env: SITE, fetch: offline })).toBeNull();
  });
});

describe("where a document is read", () => {
  test("on the legal site, or at the operator's own address", () => {
    expect(legalUrl("terms", SITE)).toBe("https://legal.example/terms");
    expect(legalUrl("terms", { ...SITE, NEXT_PUBLIC_TERMS_URL: "https://hotel.example/terms" })).toBe("https://hotel.example/terms");
  });

  test("an operator's privacy policy also covers hosts, unless they have a separate one", () => {
    const env = { NEXT_PUBLIC_PRIVACY_URL: "https://hotel.example/p" };
    expect(legalUrl("host-privacy", env)).toBe("https://hotel.example/p");
    expect(legalUrl("host-privacy", { ...env, NEXT_PUBLIC_HOST_PRIVACY_URL: "https://hotel.example/hp" })).toBe("https://hotel.example/hp");
  });

  test("a link that isn't http(s) is refused, and never replaced by our own text", async () => {
    for (const url of ["javascript:alert(1)", "not a url"]) {
      expect(legalUrl("host-agreement", { ...SITE, HOST_AGREEMENT_URL: url })).toBeNull();
      expect(await currentLegal("host-agreement", { env: { ...SITE, HOST_AGREEMENT_URL: url }, ...answers(file) })).toBeNull();
    }
  });
});
