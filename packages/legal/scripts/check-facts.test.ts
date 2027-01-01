import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { POLICY_VERSION } from "@openbookings/pricing";
import { HOST_AGREEMENT_VERSION } from "../../authz/src/host-agreement";
import { LEGAL_FACTS, type FactKey } from "../src/facts";
import { importedFacts } from "../src/import-facts";
import { APP_FACTS, READ_FROM_VERSION, same } from "./app-facts";
import { checkPublished, factDifferences, touchesLegalRules } from "./check-facts";

const ROOT = join(import.meta.dir, "../../..");
const WEB = "https://web.test";
const BUSINESS = "https://business.test";
const at = { inForce: { version: "1.12", effectiveAt: "2026-12-26T23:00:00Z" }, upcoming: null };

/** A site that answers these addresses, and 404 for the rest. */
const site = (pages: Record<string, unknown>) =>
  (async (url: string) => {
    const page = pages[url];
    if (page instanceof Response) return page;
    return page === undefined ? new Response(null, { status: 404 }) : Response.json(page);
  }) as unknown as typeof fetch;

test("every fact has a number in the code, or the code reads it from the version", () => {
  expect([...Object.keys(APP_FACTS), ...READ_FROM_VERSION].sort()).toEqual(Object.keys(LEGAL_FACTS).sort());
});

test("a fact the code reads from the version may differ between the one in force and the announced one", () => {
  const read: FactKey[] = [...READ_FROM_VERSION, "reviewWindowDays"];
  for (const days of [30, 14]) expect(factDifferences("terms", { reviewWindowDays: days }, read)).toEqual([]);
  expect(factDifferences("terms", { reviewWindowDays: 14 })).toHaveLength(1);
});

test("the texts of today and the code agree", () => {
  expect(factDifferences("host-agreement", importedFacts("host-agreement", HOST_AGREEMENT_VERSION))).toEqual([]);
  for (const document of ["host-privacy", "terms", "privacy"] as const) expect(factDifferences(document, importedFacts(document, "9999"))).toEqual([]);
});

test("names every fact the code doesn't follow", () => {
  expect(factDifferences("host-agreement", { commissionPercent: 5, reviewWindowDays: 30, cancellationPolicy: "annex-b-2099" as never })).toEqual([
    "Commission percent is 5 in the text and 4.5 in the code",
    "the code has no rules called annex-b-2099",
  ]);
  // The windows come from the version's own rules, not from a constant.
  expect(factDifferences("host-agreement", { cancellationPolicy: POLICY_VERSION, freeCancellationFlexHours: 48 })).toEqual([
    `Free cancellation Flex hours is 48 in the text and 24 in ${POLICY_VERSION}`,
  ]);
  expect(factDifferences("terms", { brandNew: 3 } as never)).toEqual(["the code doesn't know the fact brandNew"]);
});

test("compares the version in force and the upcoming one", async () => {
  const get = site({
    [`${WEB}/legal/current.json`]: { terms: { inForce: { version: "t1", effectiveAt: "2026-12-17T23:00:00Z" }, upcoming: { version: "t2", effectiveAt: "2027-02-14T23:00:00Z" } } },
    [`${WEB}/legal/en/terms/v/t1.json`]: { facts: { reviewWindowDays: 30 } },
    [`${WEB}/legal/en/terms/v/t2.json`]: { facts: { reviewWindowDays: 14 } },
    [`${BUSINESS}/legal/current.json`]: { "host-agreement": at },
    [`${BUSINESS}/legal/host-agreement/v/1.12.json`]: { facts: { commissionPercent: 4.5 } },
  });
  expect(await checkPublished([WEB, BUSINESS], get)).toEqual({
    differences: ["terms t2, from 15 February 2027: Review window days is 14 in the text and 30 in the code"],
    unread: [],
    notes: [],
  });
});

test("says what it couldn't read, and checks the rest", async () => {
  const get = site({
    [`${WEB}/legal/current.json`]: {},
    [`${BUSINESS}/legal/current.json`]: { "host-agreement": at, "host-privacy": { inForce: { version: "p1", effectiveAt: "2026-12-30T23:00:00Z" }, upcoming: null } },
    [`${BUSINESS}/legal/host-agreement/v/1.12.json`]: new Response(null, { status: 307, headers: { Location: "/login" } }),
    [`${BUSINESS}/legal/host-privacy/v/p1.json`]: { facts: { invitationDays: 8 } },
  });
  const { differences, unread, notes } = await checkPublished([WEB, BUSINESS, "https://gone.test"], get);
  expect(differences).toEqual(["host-privacy p1: Invitation days is 8 in the text and 7 in the code"]);
  expect(unread).toEqual(["https://gone.test/legal/current.json answered 404"]);
  // Not the pull request's fault, whatever it changes.
  expect(notes).toEqual([`${WEB} shows no text from the database`, `${BUSINESS}/legal/host-agreement/v/1.12.json asks to sign in`]);
});

test("knows which changes touch a legal rule", () => {
  for (const path of ["packages/pricing/src/policy-rules.ts", "packages/legal/src/facts.ts", "apps/web/content/legal/terms/2027-02-01/en.mdx", "packages/stripe/src/payments/commission-rate.ts", "packages/db/src/host-retention.ts"]) {
    expect([path, touchesLegalRules([path])]).toEqual([path, true]);
  }
  // And every file the numbers come from.
  const imports = [...readFileSync(join(import.meta.dir, "app-facts.ts"), "utf8").matchAll(/from "(\.\.[^"]+)"/g)].map((m) => relative(ROOT, join(import.meta.dir, m[1]!)));
  expect(imports.length).toBeGreaterThan(10);
  for (const path of imports) expect([path, touchesLegalRules([`${path}.ts`]) || touchesLegalRules([`${path}/index.ts`])]).toEqual([path, true]);
  expect(touchesLegalRules(["apps/web/app/page.tsx", "packages/legal-notes.md", "README.md"])).toBe(false);
});

test("one fact that several constants follow: they have to be the same", () => {
  expect(same("years", { LOG: 2, NOTES: 2 })).toBe(2);
  expect(() => same("years", { LOG: 2, NOTES: 3 })).toThrow('{"LOG":2,"NOTES":3}');
});
