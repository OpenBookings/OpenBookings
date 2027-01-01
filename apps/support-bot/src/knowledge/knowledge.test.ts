import { describe, expect, it, spyOn } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import { HOST_PRIVACY_VERSION } from "@openbookings/authz/host-privacy";
import { parseMdx, plainText, splitLong } from "./mdx";
import { knowledgeFor, legalVersionsOf, searchHelp, searchHelpForBooking } from "./index";
import { KnowledgeIndex } from "./search";
import { currentLegalVersion, KNOWLEDGE_PATHS, loadKnowledge, REPO_ROOT, versionOn } from "./sources";

const URLS = { docs: "https://docs.example", web: "https://web.example", business: "https://biz.example" };
// The real files: these tests break when a source moves, which is the point.
const knowledge = loadKnowledge(URLS);

describe("parseMdx", () => {
  it("splits help docs on headings and keeps callout text", () => {
    const page = parseMdx(
      `---\ntitle: Photos\n---\n\nIntro line.\n\n## How to add one\n\nClick **Add**.\n\n<Callout type="warn">\n  Max 20 photos.\n</Callout>\n`,
      "x",
    );
    expect(page.title).toBe("Photos");
    expect(page.sections).toEqual([
      { heading: "Photos", anchor: null, text: "Intro line." },
      { heading: "How to add one", anchor: "how-to-add-one", text: "Click Add.\n\nMax 20 photos." },
    ]);
  });

  it("reads <Section> blocks with their ids as anchors", () => {
    const page = parseMdx(
      `export const title = "Terms";\n\n<Lead>Short version.</Lead>\n\n<Section id="our-role" number="2" title="Our role">\n\n**2.1** We are a [platform](https://x).\n\n</Section>`,
      "x",
    );
    expect(page.title).toBe("Terms");
    expect(page.sections.at(-1)).toEqual({ heading: "2. Our role", anchor: "our-role", text: "2.1 We are a platform." });
  });

  it("strips tags until none are left, so nested fragments can't form a new one", () => {
    expect(plainText("a <scr<x>ipt>b</scr</x>ipt> c")).toBe("a b c");
  });

  it("drops tables' separator rows and code, keeps words", () => {
    expect(plainText("| a | b |\n|---|---|\n| 1 | 2 |\n\n```ts\nsecret()\n```")).toBe("| a | b |\n| 1 | 2 |");
  });

  it("splits long text on paragraphs and never exceeds the limit", () => {
    const pieces = splitLong(["a".repeat(800), "b".repeat(800), "c".repeat(3000)].join("\n\n"), 1000);
    expect(pieces.every((p) => p.length <= 1000)).toBe(true);
    expect(pieces.join("").replace(/\n/g, "")).toBe("a".repeat(800) + "b".repeat(800) + "c".repeat(3000));
  });
});

describe("sources", () => {
  it("gives guests only the current Terms and Privacy Policy, in English", () => {
    const registry = readFileSync(join(REPO_ROOT, KNOWLEDGE_PATHS.legalRegistry), "utf8");
    const versions = { terms: currentLegalVersion(registry, "terms"), privacy: currentLegalVersion(registry, "privacy") };
    expect(new Set(knowledge.guest.chunks.map((c) => c.source))).toEqual(new Set(["Terms of Service", "Privacy Policy"]));
    for (const c of knowledge.guest.chunks) {
      const slug = c.source === "Terms of Service" ? "terms" : "privacy";
      expect(c.version).toBe(versions[slug]);
      expect(c.url.startsWith(`https://web.example/legal/en/${slug}/v/${versions[slug]}`)).toBe(true);
      expect(existsSync(join(REPO_ROOT, KNOWLEDGE_PATHS.guestLegal, slug, versions[slug], "en.mdx"))).toBe(true);
    }
  });

  it("gives hosts the Business help docs, the Host Agreement they accept now and the Privacy notice for hosts, nothing self-hosted", () => {
    expect(new Set(knowledge.host.chunks.map((c) => c.source))).toEqual(
      new Set(["Help docs", "Host Agreement", "Privacy notice for hosts"]),
    );
    for (const c of knowledge.host.chunks) {
      if (c.source === "Host Agreement") {
        expect(c.version).toBe(HOST_AGREEMENT_VERSION);
        expect(c.url).toBe(`https://biz.example/legal/host-agreement/v/${HOST_AGREEMENT_VERSION}`);
      } else if (c.source === "Privacy notice for hosts") {
        expect(c.version).toBe(HOST_PRIVACY_VERSION);
        expect(c.url.startsWith(`https://biz.example/legal/host-privacy/v/${HOST_PRIVACY_VERSION}`)).toBe(true);
      } else {
        expect(c.url.startsWith("https://docs.example/business")).toBe(true);
      }
      expect(c.url).not.toContain("self-hosted");
    }
  });

  it("leaves no MDX markup in what the model reads", () => {
    for (const c of [...knowledge.guest.chunks, ...knowledge.host.chunks]) {
      expect(c.text).not.toMatch(/<\/?[A-Z][A-Za-z]*[\s>]|^export const|\]\(/m);
      expect(c.text.length).toBeLessThanOrEqual(1500);
    }
  });
});

describe("the texts a booking was made under", () => {
  const { terms: termsRegistry, hostAgreement: agreementRegistry } = knowledge.registries;
  const booking = (terms_version: string | null, host_agreement_version: string | null) => ({
    booking_id: "9bf6209d-0000-4000-8000-000000000000",
    terms_version,
    host_agreement_version,
    confirmed_at: "2026-12-14T09:00:00Z",
    created_at: "2026-12-14T09:00:00Z",
  });

  it("finds the version in force on a day", () => {
    expect(versionOn(termsRegistry, "2026-12-17", "terms")).toBe("2026-12-12");
    expect(versionOn(termsRegistry, "2026-12-18", "terms")).toBe("2026-12-18");
    expect(versionOn(termsRegistry, "2026-10-01", "terms")).toBeNull();
    expect(versionOn(agreementRegistry, "2026-11-27")).toBe("1.6"); // 1.5 has the same date
  });

  it("takes the stored versions, and else goes by the day in Amsterdam the booking was made", () => {
    expect(legalVersionsOf(booking("2026-11-20", "1.4"))).toEqual({ terms: "2026-11-20", hostAgreement: "1.4" });
    expect(legalVersionsOf(booking(null, null))).toEqual({ terms: "2026-12-12", hostAgreement: "1.9" });
    // As Postgres writes it: 23:30 UTC on the 17th is the 18th in Amsterdam.
    expect(legalVersionsOf({ ...booking(null, null), confirmed_at: "2026-12-17 23:30:00+00" })).toEqual({ terms: "2026-12-18", hostAgreement: "1.10" });
    expect(legalVersionsOf({ ...booking(null, null), confirmed_at: null, created_at: "2026-10-01 10:00:00+00" })).toEqual({ terms: null, hostAgreement: null });
  });

  it("gives a guest the Terms of that version, and the current Privacy Policy", () => {
    const termsOf = (terms: string) => knowledgeFor("guest", { terms, hostAgreement: null }).chunks.filter((c) => c.source === "Terms of Service");
    const has72 = (terms: string) => termsOf(terms).some((c) => c.text.includes("within 72 hours of finding it"));
    expect(has72("2026-12-12")).toBe(false);
    expect(has72("2026-12-18")).toBe(true);
    expect(new Set(termsOf("2026-12-12").map((c) => c.version))).toEqual(new Set(["2026-12-12"]));
    expect(termsOf("2026-12-12").every((c) => c.url.includes("/legal/en/terms/v/2026-12-12"))).toBe(true);
    const privacy = (chunks: { source: string; version: string | null; text: string }[]) => chunks.filter((c) => c.source === "Privacy Policy").map((c) => [c.version, c.text]);
    expect(privacy(knowledgeFor("guest", { terms: "2026-12-12", hostAgreement: null }).chunks)).toEqual(privacy(knowledge.guest.chunks));
  });

  it("gives a host that version's Annex B, and the rest of the agreement as it is now", () => {
    const agreement = knowledgeFor("host", { terms: null, hostAgreement: "1.9" }).chunks.filter((c) => c.source === "Host Agreement");
    const annexB = agreement.filter((c) => c.title.includes("Annex B"));
    expect(annexB.length).toBeGreaterThan(0);
    for (const c of annexB) {
      expect(c.version).toBe("1.9");
      expect(c.url).toEndWith("/legal/host-agreement/v/1.9");
    }
    const section4 = agreement.filter((c) => c.title.includes("› 4. "));
    expect(section4.length).toBeGreaterThan(0);
    expect(agreement.filter((c) => !annexB.includes(c)).every((c) => c.version === HOST_AGREEMENT_VERSION)).toBe(true);
  });

  it("has no text for a version that was never published or isn't known, and says who answers then", () => {
    const logged = spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const v of [null, "9.99"]) {
        expect(knowledgeFor("host", { terms: null, hostAgreement: v }).chunks.some((c) => c.title.includes("Annex B"))).toBe(false);
      }
      for (const v of [null, "2099-01-01"]) {
        expect(knowledgeFor("guest", { terms: v, hostAgreement: null }).chunks.some((c) => c.source === "Terms of Service")).toBe(false);
      }
      expect(logged.mock.calls.map((c) => JSON.stringify(c)).filter((l) => /9\.99|2099-01-01/.test(l)).length).toBeGreaterThanOrEqual(2);
      for (const [audience, b] of [
        ["host", booking(null, "9.99")],
        ["guest", booking("2099-01-01", null)],
        ["host", { ...booking(null, null), confirmed_at: "2026-10-01T00:00:00Z" }],
        ["guest", { ...booking(null, null), confirmed_at: "2026-10-01T00:00:00Z" }],
      ] as const) {
        const result = searchHelpForBooking(audience, b, "keep personal data how long");
        expect(result.note).toContain("call escalate_to_human");
      }
    } finally {
      logged.mockRestore();
    }
  });

  it("names the booking next to its own text only, and notes when that text is an older one", () => {
    const old = searchHelpForBooking("host", booking(null, "1.9"), "property unable to provide the stay full refund");
    if (!old.found) throw new Error("nothing found");
    const mine = old.passages.filter((p) => p.title.includes("Annex B"));
    expect(mine.length).toBeGreaterThan(0);
    for (const p of old.passages) expect(p.in_force_for).toEqual(mine.includes(p) ? ["OB-9BF6-209D"] : undefined);
    expect(old.note).toContain("OB-9BF6-209D");

    const now = searchHelpForBooking("host", booking(null, HOST_AGREEMENT_VERSION), "property unable to provide the stay full refund");
    if (!now.found) throw new Error("nothing found");
    expect(now.passages.find((p) => p.title.includes("Annex B"))?.in_force_for).toEqual(["OB-9BF6-209D"]);
    expect(now.note).toBeUndefined();
  });

  it("gives a host all the rules of an older booking, whatever the search finds: only then can their silence be read", () => {
    const annexB = knowledgeFor("host", { terms: null, hostAgreement: "1.9" }).chunks.filter((c) => c.title.includes("Annex B")).map((c) => c.text);
    for (const query of ["how long guest has to report a problem with the stay", "broken shower report time"]) {
      const old = searchHelpForBooking("host", booking(null, "1.9"), query);
      if (!old.found) throw new Error("nothing found");
      expect(old.passages.slice(0, annexB.length).map((p) => p.text)).toEqual(annexB);
    }
    const now = searchHelpForBooking("host", booking(null, HOST_AGREEMENT_VERSION), "how long guest has to report a problem with the stay");
    if (!now.found) throw new Error("nothing found");
    expect(now.passages.length).toBeLessThanOrEqual(3);
  });

  it("tells Roy that silence means no rule only for a host: a guest's search gives some of the Terms, not all", () => {
    const note = (audience: "guest" | "host", b: ReturnType<typeof booking>) => searchHelpForBooking(audience, b, "cancel refund").note;
    expect(note("host", booking(null, "1.9"))).toContain("say that they set none");
    expect(note("guest", booking("2026-11-20", null))).toContain("older Terms");
    expect(note("guest", booking("2026-11-20", null))).not.toMatch(/set none|help docs/i);
  });

  it("leaves out the help sections that restate today's rules when the booking has older ones, or ones that aren't here", () => {
    const helpOf = (hostAgreement: string | null) => knowledgeFor("host", { terms: null, hostAgreement }).chunks.filter((c) => c.source === "Help docs");
    const says72 = (hostAgreement: string | null) => helpOf(hostAgreement).some((c) => c.text.includes("within 72 hours of finding it"));
    expect([says72(HOST_AGREEMENT_VERSION), says72("1.9"), says72(null)]).toEqual([true, false, false]);
    // How the app works is the same for every booking.
    for (const v of ["1.9", null]) expect(helpOf(v).some((c) => c.title === "Cancellations and no-shows › The actions")).toBe(true);
    const now = searchHelpForBooking("host", booking(null, HOST_AGREEMENT_VERSION), "how long guest has to report a problem with the stay");
    if (!now.found) throw new Error("nothing found");
    expect(now.passages.find((p) => p.title.endsWith("When something is wrong with the stay"))?.in_force_for).toEqual(["OB-9BF6-209D"]);
  });
});

describe("search", () => {
  it.each([
    ["host", "when do I get paid", "/business/getting-paid/when-you-get-paid"],
    ["host", "chargeback dispute", "/business/getting-paid/disputes-and-chargebacks"],
    ["host", "commission on refunds", "how-commission-works"],
    ["guest", "how long do you keep my data", "/legal/en/privacy/"],
    ["guest", "property cancelled my booking refund", "/legal/en/terms/"],
  ] as const)("%s: %s → %s", (audience, query, expected) => {
    const urls = knowledge[audience].search(query).map((h) => h.chunk.url);
    expect(urls.some((u) => u.includes(expected))).toBe(true);
  });

  it.each(["write me a poem about cats", "bitcoin price today", "what is the capital of France"])(
    "finds nothing for an off-topic question: %s",
    (query) => {
      expect(knowledge.guest.search(query)).toEqual([]);
      expect(knowledge.host.search(query)).toEqual([]);
    },
  );

  it("returns one passage per section", () => {
    const keys = knowledge.guest.search("keep data how long").map((h) => `${h.chunk.url}|${h.chunk.title}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("ranks a passage about one kind of hotel below a general one, unless the query names its topic", () => {
    const passage = (title: string, topicWords?: string[]) => ({
      source: "Help docs", title, url: `https://docs.example/${title}`, version: null, text: "Set a minimum stay for your dates.", topicWords,
    });
    const index = new KnowledgeIndex([passage("Minimum stay", ["siteminder"]), passage("Setting restrictions on dates")]);
    const top = (query: string) => index.search(query).map((h) => h.chunk.title);
    expect(top("minimum stay")).toEqual(["Setting restrictions on dates", "Minimum stay"]);
    expect(top("minimum stay in SiteMinder")[0]).toBe("Minimum stay");
  });

  it("does not match on a single shared word in a longer query", () => {
    const index = new KnowledgeIndex([
      { source: "Help docs", title: "Rooms", url: "u", version: null, text: "Add a room to your property." },
    ]);
    expect(index.search("room service menu")).toEqual([]);
    expect(index.search("add room")).toHaveLength(1);
  });
});

describe("searchHelp", () => {
  it("gives a page named whole with its sections, after the ones named in full", () => {
    const passage = (title: string) => ({ source: "Help docs", title, url: `https://docs.example/${title}`, version: null, text: "t" });
    const index = new KnowledgeIndex(["Cancellations", "Cancellations › Early departure", "Cancellations › No-shows", "Reviews › Replies"].map(passage));
    const titles = (sections: string[]) => index.sections(sections).map((c) => c.title);
    expect(titles(["Cancellations"])).toEqual(["Cancellations", "Cancellations › Early departure", "Cancellations › No-shows"]);
    expect(titles(["Cancellations", "Reviews › Replies"])).toEqual([
      "Cancellations", "Reviews › Replies", "Cancellations › Early departure", "Cancellations › No-shows",
    ]);
    expect(titles(["Reviews › Replies"])).toEqual(["Reviews › Replies"]);
  });

  it("hands back passages with their links and the rule to cite them", () => {
    const result = searchHelp(knowledge.host, "when do I get paid");
    expect(result.found).toBe(true);
    if (!result.found) return;
    expect(result.passages[0]?.url).toContain("https://docs.example/business/");
    expect(result.how_to_use).toContain("url");
    expect(result.how_to_use).toContain("linked text is what applies");
  });

  it("tells the model not to fall back on general knowledge when nothing matches", () => {
    const result = searchHelp(knowledge.guest, "bitcoin price today");
    expect(result).toMatchObject({ found: false });
    if (result.found) return;
    expect(result.note).toContain("Do not answer from general knowledge");
  });
});

describe("contents", () => {
  const chunk = (source: string, title: string) => ({ source, title, url: "https://docs.example/x", version: null, text: "t" });

  it("lists each page once with its headings, without the generic ones", () => {
    const index = new KnowledgeIndex([
      chunk("Help docs", "Photos"),
      chunk("Help docs", "Photos › Overview"),
      chunk("Help docs", "Photos › How to add room photos"),
      // A long section split in two is still one heading.
      chunk("Help docs", "Photos › How to add room photos"),
      chunk("Help docs", "Photos › Limitations and warnings"),
      chunk("Help docs", "Glossary"),
      chunk("Host Agreement", "Host Agreement › 5. Refunds and Disputes"),
    ]);
    expect(index.contents()).toBe(
      "Help docs:\n- Photos: How to add room photos\n- Glossary\n\nHost Agreement:\n- Host Agreement: 5. Refunds and Disputes",
    );
  });

  it("covers every host help page, and stays small enough to send on every model call", () => {
    const contents = knowledge.host.contents();
    const pages = new Set(knowledge.host.chunks.filter((c) => c.source === "Help docs").map((c) => c.title.split(" › ")[0]!));
    for (const page of pages) expect(contents).toContain(`- ${page}`);
    // About 900 tokens today. Past this, list page titles only.
    expect(contents.length).toBeLessThan(8_000);
  });
});
