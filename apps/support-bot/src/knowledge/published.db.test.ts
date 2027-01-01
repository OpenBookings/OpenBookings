import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { describeWithDb } from "@openbookings/db/testing";
import { NoLegalVersionError } from "@openbookings/legal";
import { importLegalVersions, type ImportEntry } from "@openbookings/legal/import";
import { beginLegalTest, emptyLegalTables, legalTestDb, midnight, publish } from "@openbookings/legal/testing";
import { policyRuleLines, POLICY_VERSION } from "@openbookings/pricing";
import { GUEST_AGENT } from "../agent/loop";
import { policyView } from "../policy-view";
import { currentRules, getKnowledge, knowledgeFor, legalVersionsOf, refreshKnowledge, rulesReplacedOn, setKnowledgeForTests } from "./index";

/** As packages/legal/scripts/import.ts puts them in. By path: each app type-checks its own files. */
async function published(): Promise<ImportEntry[]> {
  const apps = await Promise.all(["business", "web"].map((app): Promise<{ legalImportEntries(): ImportEntry[] }> => import(`../../../${app}/lib/legal/import-entries`)));
  return apps.flatMap((app) => app.legalImportEntries());
}

const MARKDOWN = (what: string) => `<Section id="our-role" number="1" title="Our role">\n\nWe rent out ${what}.\n\n</Section>\n\n<Section id="annex-b" number="B" title="Annex B">\n\nCancel ${what} for free.\n\n</Section>\n`;

describeWithDb("the texts Roy reads, from the database", () => {
  let db: Awaited<ReturnType<typeof legalTestDb>>;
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
    setKnowledgeForTests(undefined);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
    setKnowledgeForTests(undefined);
    if (source === undefined) delete process.env.LEGAL_SOURCE;
    else process.env.LEGAL_SOURCE = source;
  });

  const agreement = (version: string) => ({ document: "host-agreement" as const, version, texts: [{ title: "Host Agreement", markdown: MARKDOWN(version) }] });
  const texts = () => getKnowledge().host.chunks.filter((c) => c.source === "Host Agreement").map((c) => c.text);

  test("every published version reads the same as from the repo", async () => {
    await importLegalVersions(db, await published());
    const passages = () => {
      const { terms, "host-agreement": hostAgreement } = getKnowledge().texts;
      return [
        ...getKnowledge().guest.chunks,
        ...getKnowledge().host.chunks,
        ...terms.flatMap((v) => knowledgeFor("guest", { terms: v.version, hostAgreement: null }).chunks),
        ...hostAgreement.flatMap((v) => knowledgeFor("host", { terms: null, hostAgreement: v.version }).chunks),
      ];
    };
    process.env.LEGAL_SOURCE = "repo";
    await refreshKnowledge(db);
    const fromRepo = passages();
    setKnowledgeForTests(undefined);
    process.env.LEGAL_SOURCE = "db";
    await refreshKnowledge(db);
    expect(passages()).toEqual(fromRepo);
    const undated = { terms_version: null, host_agreement_version: null, confirmed_at: "2026-11-27T12:00:00Z", created_at: "2026-11-27T12:00:00Z" };
    expect(legalVersionsOf(undated)).toEqual({ terms: "2026-11-27", hostAgreement: "1.6" });
  });

  test("reads again when another version takes effect, and not before", async () => {
    process.env.LEGAL_SOURCE = "host-agreement";
    await publish(db, await midnight(db, -10), [agreement("h1")]);
    await refreshKnowledge(db);
    const first = getKnowledge();
    expect(texts().join()).toContain("We rent out h1");

    await publish(db, await midnight(db, 40), [agreement("h2")]);
    await refreshKnowledge(db);
    expect(getKnowledge()).toBe(first);
    knowledgeFor("host", { terms: null, hostAgreement: null });

    await publish(db, await midnight(db, 0), [agreement("h3")]);
    await Promise.all([refreshKnowledge(db), refreshKnowledge(db)]);
    expect(texts().join()).toContain("We rent out h3");
    // A booking from before keeps its cancellation rules; the rest is today's.
    const older = knowledgeFor("host", { terms: null, hostAgreement: "h1" }).chunks.filter((c) => c.source === "Host Agreement");
    expect(older.map((c) => [c.version, c.text])).toEqual([["h3", "We rent out h3."], ["h1", "Cancel h1 for free."]]);
  });

  test("without a text in force it says so, and never falls back to the repo", async () => {
    process.env.LEGAL_SOURCE = "host-agreement";
    expect(refreshKnowledge(db)).rejects.toThrow(NoLegalVersionError);
    expect(() => getKnowledge()).toThrow("refreshKnowledge");
  });

  test("the version in force chooses the rules Roy gives, and the release date ends the old ones", async () => {
    const REV3 = "annex-b-2026-10-30-rev3";
    process.env.LEGAL_SOURCE = "host-agreement";
    await publish(db, await midnight(db, -10), [{ ...agreement("h1"), facts: { cancellationPolicy: POLICY_VERSION } }]);
    await refreshKnowledge(db);
    expect(rulesReplacedOn(POLICY_VERSION)).toBeNull();
    expect(GUEST_AGENT.systemPrompt).toContain(policyRuleLines(POLICY_VERSION).noShow);

    await publish(db, await midnight(db, 0), [{ ...agreement("h2"), facts: { cancellationPolicy: REV3 } }]);
    await refreshKnowledge(db);
    expect(currentRules()).toBe(REV3);
    expect(GUEST_AGENT.systemPrompt).toContain(policyRuleLines(REV3).noShow);
    expect(GUEST_AGENT.systemPrompt).not.toContain(policyRuleLines(POLICY_VERSION).noShow);
    const today = new Date().toLocaleDateString("en-GB", { timeZone: "Europe/Amsterdam", day: "numeric", month: "long", year: "numeric" });
    expect(rulesReplacedOn(POLICY_VERSION)).toBe(today);
    const room = { cancellation_tier: "flex" as const, check_in_at: "2031-11-10T14:00:00Z", full_refund_until: "2031-11-09T14:00:00Z", cancelled_at: null, policy_version: POLICY_VERSION };
    expect(policyView(room, "Europe/Amsterdam", null, new Date())).toMatchObject({ older_rules: expect.stringContaining(`made before ${today}`) });
  });
});
