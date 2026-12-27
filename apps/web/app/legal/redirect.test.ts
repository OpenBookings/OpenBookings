import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { redirectToLegal } from "./redirect";

const SETTINGS = ["NEXT_PUBLIC_LEGAL_SITE_URL", "NEXT_PUBLIC_TERMS_URL", "NEXT_PUBLIC_PRIVACY_URL"] as const;
const before = SETTINGS.map((name) => process.env[name]);
const clear = () => SETTINGS.forEach((name) => delete process.env[name]);
beforeEach(clear);
afterEach(() => SETTINGS.forEach((name, i) => (before[i] === undefined ? delete process.env[name] : (process.env[name] = before[i]))));

/** Next's redirect() and notFound() throw; the digest says what they do. */
function outcome(doc: string, version?: string): string {
  try {
    redirectToLegal(doc, version);
  } catch (error) {
    return (error as { digest: string }).digest;
  }
  return "nothing";
}

describe("the old addresses of the legal texts", () => {
  test("/legal/en/terms goes to the legal site, and a version to that version", () => {
    process.env.NEXT_PUBLIC_LEGAL_SITE_URL = "https://legal.example";
    expect(outcome("terms")).toContain(";https://legal.example/terms;");
    expect(outcome("terms", "2.0")).toContain(";https://legal.example/terms/v/2.0;");
  });

  test("an operator's own document has no versions of ours", () => {
    process.env.NEXT_PUBLIC_TERMS_URL = "https://hotel.example/terms";
    expect(outcome("terms", "2.0")).toContain(";https://hotel.example/terms;");
  });

  test("with nothing set, or for another document, it is a 404", () => {
    expect(outcome("terms")).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    process.env.NEXT_PUBLIC_LEGAL_SITE_URL = "https://legal.example";
    expect(outcome("imprint")).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
  });
});
