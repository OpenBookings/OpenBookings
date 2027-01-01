import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import type { Client } from "pg";
import { describeWithDb } from "@openbookings/db/testing";
import { HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import { NoLegalVersionError, policyForConsent } from "@openbookings/legal";
import { beginLegalTest, emptyLegalTables, legalTestDb, midnight, publish } from "@openbookings/legal/testing";
import { POLICY_VERSION } from "@openbookings/pricing";
import { getCurrentVersion, getDocument } from "./documents";
import { bookingVersions, indexedLegalPages, termsHref } from "./published";

const REV3 = { cancellationPolicy: "annex-b-2026-10-30-rev3" } as const;

describeWithDb("what the site takes from the published texts", () => {
  let db: Client;
  const source = process.env.LEGAL_SOURCE;
  beforeAll(async () => {
    db = await legalTestDb();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    await beginLegalTest(db);
    await emptyLegalTables(db);
    process.env.LEGAL_SOURCE = "db";
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
    if (source === undefined) delete process.env.LEGAL_SOURCE;
    else process.env.LEGAL_SOURCE = source;
  });

  test("a booking gets the versions in force, not the announced ones", async () => {
    await publish(db, await midnight(db, -10), [{ document: "terms", version: "t1" }, { document: "host-agreement", version: "h1", facts: REV3 }]);
    await publish(db, await midnight(db, 40), [{ document: "terms", version: "t2" }, { document: "host-agreement", version: "h2", facts: { cancellationPolicy: POLICY_VERSION } }]);
    expect(await bookingVersions(db)).toEqual({ policyVersion: REV3.cancellationPolicy, termsVersion: "t1", hostAgreementVersion: "h1" });
  });

  test("no version in force stops the booking", async () => {
    await publish(db, await midnight(db, -10), [{ document: "terms", version: "t1" }]);
    expect(bookingVersions(db)).rejects.toThrow(NoLegalVersionError);
  });

  test("each document follows its own setting", async () => {
    const terms = getCurrentVersion(getDocument("terms")!).version;
    await publish(db, await midnight(db, -10), [{ document: "host-agreement", version: "h1", facts: REV3 }]);
    process.env.LEGAL_SOURCE = "host-agreement";
    expect(await bookingVersions(db)).toEqual({ policyVersion: REV3.cancellationPolicy, termsVersion: terms, hostAgreementVersion: "h1" });
    process.env.LEGAL_SOURCE = "repo";
    expect(await bookingVersions(db)).toEqual({ policyVersion: POLICY_VERSION, termsVersion: terms, hostAgreementVersion: HOST_AGREEMENT_VERSION });
  });

  test("checkout links to the hold's Terms when they are published", async () => {
    await publish(db, await midnight(db, -10), [{ document: "terms", version: "t1" }]);
    expect(await termsHref(db, "t1")).toBe("/legal/en/terms/v/t1");
    expect(await termsHref(db, "gone")).toBe("/legal/en/terms");
    expect(await termsHref(db, undefined)).toBe("/legal/en/terms");
    process.env.LEGAL_SOURCE = "repo";
    expect(await termsHref(db, "t1")).toBe("/legal/en/terms");
    expect(await termsHref(db, "2026-12-12")).toBe("/legal/en/terms/v/2026-12-12");
  });

  test("the cookie record names the policy in force, or none", async () => {
    expect(await policyForConsent(db, "privacy")).toBeNull();
    await publish(db, await midnight(db, -10), [{ document: "privacy", version: "p1" }]);
    expect(await policyForConsent(db, "privacy")).toBe("privacy@p1/en");
    await publish(db, await midnight(db, -2), [{ document: "privacy", version: "p2" }]);
    expect(await policyForConsent(db, "privacy")).toBe("privacy@p2/en");
    expect(await policyForConsent(db, "privacy", new Date(await midnight(db, -5)))).toBe("privacy@p1/en");
    process.env.LEGAL_SOURCE = "repo";
    expect(await policyForConsent(db, "privacy")).toBeUndefined();
  });

  test("the sitemap has the reviewed languages of the text in force", async () => {
    const texts = [{}, { locale: "nl" as const, translationStatus: "draft" as const }, { locale: "fr" as const }];
    const at = await midnight(db, -10);
    await publish(db, at, [{ document: "terms", version: "t1", texts }]);
    await publish(db, await midnight(db, 40), [{ document: "terms", version: "t2" }]);
    // No Privacy Policy yet: no address for it, and the rest of the sitemap stands.
    expect(await indexedLegalPages(db)).toEqual([{ slug: "terms", locales: ["en", "fr"], lastModified: new Date(at) }]);
    process.env.LEGAL_SOURCE = "repo";
    expect(await indexedLegalPages(db)).toEqual(
      (["privacy", "terms"] as const).map((slug) => ({ slug, locales: ["en"], lastModified: getCurrentVersion(getDocument(slug)!).lastUpdated })),
    );
  });
});
