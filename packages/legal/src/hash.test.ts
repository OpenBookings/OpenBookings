import { expect, test } from "bun:test";
import { contentHash } from "./hash";

const en = { locale: "en" as const, title: "Terms", markdown: "One\nTwo\n", inShort: ["Short"] };
const nl = { locale: "nl" as const, title: "Voorwaarden", markdown: "Eén\n", inShort: [] };
const base = { document: "terms" as const, version: "2.0", facts: { commissionPercent: 4.5, reviewWindowDays: 14 }, texts: [en, nl] };

test("is a prefixed SHA-256 that stays the same between releases of the code", () => {
  expect(contentHash(base)).toMatch(/^v1:[0-9a-f]{64}$/);
  // Changing this value means every stored hash is wrong: add a v2 instead.
  expect(contentHash(base)).toBe("v1:32c65ed6a4eaf1c49b270fbc0b174d3e61b2f89f66b88bd205ae496b1fd7d7d9");
});

test("the order of keys and languages, CRLF and missing facts don't matter", () => {
  const same = {
    texts: [{ inShort: [], markdown: "Eén\r\n", title: "Voorwaarden", locale: "nl" as const }, { ...en, markdown: "One\r\nTwo\r\n" }],
    facts: { reviewWindowDays: 14, messageDays: undefined, commissionPercent: 4.5 },
    version: "2.0",
    document: "terms" as const,
  };
  expect(contentHash(same)).toBe(contentHash(base));
});

test("every part of the content counts", () => {
  const others = [
    { ...base, document: "privacy" as const },
    { ...base, version: "2.1" },
    { ...base, facts: { ...base.facts, commissionPercent: 5 } },
    { ...base, texts: [en] },
    { ...base, texts: [{ ...en, title: "Term" }, nl] },
    { ...base, texts: [{ ...en, markdown: "One\nTwo" }, nl] },
    { ...base, texts: [{ ...en, inShort: ["Shorter"] }, nl] },
  ].map(contentHash);
  expect(new Set([contentHash(base), ...others]).size).toBe(8);
});
