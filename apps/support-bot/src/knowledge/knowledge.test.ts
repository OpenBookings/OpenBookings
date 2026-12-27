import { afterEach, describe, expect, it } from "bun:test";
import { LEGAL_ENV, LEGAL_TEXTS, legalSite, loadTestKnowledge } from "../testing/legal";
import { parseLegal, parseMdx, plainText, splitLong } from "./mdx";
import { getKnowledge, refreshKnowledge, searchHelp, setKnowledgeForTests } from "./index";
import { KnowledgeIndex } from "./search";
import { loadKnowledge } from "./sources";

// The real help docs (these tests break when they move, which is the point),
// with short stand-ins for the legal texts.
const knowledge = await loadTestKnowledge();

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

  it("keeps a legal text's sections whole, with their subheadings as words", () => {
    expect(parseLegal("# Terms\n\nIntro.\n\n## 2. Our role\n\n### 2.1 Who\n\nA platform.\n\n### 2.2 What\n\nBookings.\n", "Terms").sections).toEqual([
      { heading: "Terms", anchor: null, text: "Intro." },
      { heading: "2. Our role", anchor: "our-role", text: "2.1 Who\n\nA platform.\n\n2.2 What\n\nBookings." },
    ]);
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
  it("reads the four texts from the legal site, with links to the exact version", () => {
    const links = (index: KnowledgeIndex, source: string) =>
      index.chunks.filter((c) => c.source === source).map((c) => [c.title, c.url, c.version]);

    expect(new Set(knowledge.guest.chunks.map((c) => c.source))).toEqual(new Set(["Terms of Service", "Privacy Policy"]));
    expect(links(knowledge.guest, "Terms of Service")).toEqual([
      ["Terms of Service", "https://legal.example/terms/v/2.0", "2.0"],
      ["Terms of Service › 1. About these Terms", "https://legal.example/terms/v/2.0#about-these-terms", "2.0"],
      ["Terms of Service › 8. Cancellations, changes and refunds", "https://legal.example/terms/v/2.0#cancellations-changes-and-refunds", "2.0"],
    ]);
    expect(new Set(knowledge.host.chunks.map((c) => c.source))).toEqual(
      new Set(["Help docs", "Host Agreement", "Privacy notice for hosts"]),
    );
    expect(links(knowledge.host, "Privacy notice for hosts").at(-1)).toEqual([
      "Privacy notice for hosts › 2. What we collect",
      "https://legal.example/host-privacy/v/2.0#what-we-collect",
      "2.0",
    ]);
  });

  it("gives hosts the Business help docs, nothing self-hosted", () => {
    for (const c of knowledge.host.chunks.filter((c) => c.source === "Help docs")) {
      expect(c.url.startsWith("https://docs.example/business")).toBe(true);
    }
  });

  it("stops when a text is missing or can't be read", async () => {
    const { terms: _, ...withoutTerms } = LEGAL_TEXTS;
    const load = (fetch: typeof globalThis.fetch) => loadKnowledge("https://docs.example", { env: LEGAL_ENV, fetch });
    await expect(load(legalSite(withoutTerms))).rejects.toThrow("terms");
    await expect(load(legalSite({ ...LEGAL_TEXTS, privacy: "" }))).rejects.toThrow("privacy");
  });

  it("knows only the help docs on a self-hosted site: our legal texts are not its operator's", async () => {
    const own = await loadKnowledge("https://docs.example", { env: LEGAL_ENV, fetch: legalSite(), selfHosted: true });
    expect(own.guest.chunks).toEqual([]);
    expect(own.guest.search("refund my booking")).toEqual([]);
    expect(new Set(own.host.chunks.map((c) => c.source))).toEqual(new Set(["Help docs"]));
  });

  it("leaves no MDX markup in what the model reads", () => {
    for (const c of [...knowledge.guest.chunks, ...knowledge.host.chunks]) {
      expect(c.text).not.toMatch(/<\/?[A-Z][A-Za-z]*[\s>]|^export const|\]\(/m);
      expect(c.text.length).toBeLessThanOrEqual(1500);
    }
  });
});

describe("search", () => {
  it.each([
    ["host", "when do I get paid", "/business/getting-paid/when-you-get-paid"],
    ["host", "chargeback dispute", "/business/getting-paid/disputes-and-chargebacks"],
    ["host", "commission on refunds", "how-commission-works"],
    ["guest", "how long do you keep my data", "legal.example/privacy/"],
    ["guest", "property cancelled my booking refund", "legal.example/terms/"],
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

describe("refreshing", () => {
  // Every test file shares this module: leave it with texts.
  afterEach(() => setKnowledgeForTests(knowledge));
  const fails = async () => {
    throw new Error("the legal site is down");
  };

  it("a failed refresh keeps the texts the bot has", async () => {
    await refreshKnowledge(async () => knowledge);
    await refreshKnowledge(fails);
    expect(getKnowledge()).toBe(knowledge);
    const newer = await loadTestKnowledge();
    await refreshKnowledge(async () => newer);
    expect(getKnowledge()).toBe(newer);
  });

  it("without any texts yet, a failure stops the start", async () => {
    setKnowledgeForTests(undefined);
    await expect(refreshKnowledge(fails)).rejects.toThrow("the legal site is down");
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
