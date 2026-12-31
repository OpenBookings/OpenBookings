/**
 * Keyword search over the support knowledge (help docs and legal texts).
 *
 * BM25, the standard keyword ranking: a passage scores higher the more of the
 * query's words it contains, rare words count more than common ones, and long
 * passages don't win just by being long. At this size (a few hundred
 * passages) it runs in memory in well under a millisecond and needs no
 * embeddings service, which would be one more vendor receiving guests' words.
 * The model writes the query in English (the tool says so), which is the
 * language the sources are written in.
 */

export type KnowledgeChunk = {
  /** "Help docs", "Terms of Service", "Privacy Policy", "Host Agreement". */
  source: string;
  /** Page title › section heading. */
  title: string;
  /** Link the reader can open: the page, with an anchor where one is stable. */
  url: string;
  /** Version of a legal text; null for help docs. */
  version: string | null;
  text: string;
  /**
   * Set on passages that only hold for some hotels (one with a channel manager
   * connected): words that name their topic. A query with none of them ranks
   * these passages lower, see OFF_TOPIC_WEIGHT.
   */
  topicWords?: string[];
  /** Fixed when a guest books: the Terms, Annex B and the help sections that restate it. Everything else is as it is now. */
  perBooking?: true;
};

const STOPWORDS = new Set(
  (
    "a an and are as at be but by can could do does did for from has have how i if in into is it its me my " +
    "no not of on or our so than that the their them then there these they this to us was we what when where " +
    "which who why will with would you your yours about after before also any been being between both each " +
    "get got just more most other over own same should some such only very"
  ).split(" "),
);

/** Lowercase words without stopwords, lightly stemmed ("bookings" ≈ "booking"). */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .map(stem);
}

function stem(w: string): string {
  if (w.length <= 4) return w;
  if (w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.endsWith("ing") && w.length > 6) return w.slice(0, -3);
  if (w.endsWith("ed") && w.length > 5) return w.slice(0, -2);
  if (w.endsWith("es") && /(ss|sh|ch|x|z)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

const K1 = 1.2;
const B = 0.75;
/** Words in the heading count this many times: a heading is what a passage is about. */
const TITLE_WEIGHT = 3;
/**
 * What a passage with `topicWords` keeps of its score when the query has none
 * of them. Its pages use the same everyday words (price, minimum stay, closed)
 * as the general ones, and the general answer is the right one for most
 * hotels. Lower, not left out: it may still be all there is.
 */
const OFF_TOPIC_WEIGHT = 0.5;

export type SearchHit = { chunk: KnowledgeChunk; score: number; matched: number };

/**
 * Headings that say nothing about what a page covers. Left out of the
 * contents: every page has them, so they would only cost tokens.
 */
const GENERIC_HEADINGS = new Set(["overview", "limitations and warnings", "what's next", "welcome"]);

export class KnowledgeIndex {
  private readonly docs: { chunk: KnowledgeChunk; tf: Map<string, number>; length: number; topic: string[] }[];
  private readonly df = new Map<string, number>();
  private readonly avgLength: number;
  private contentsText: string | undefined;

  constructor(readonly chunks: KnowledgeChunk[]) {
    this.docs = chunks.map((chunk) => {
      const tokens = [...Array(TITLE_WEIGHT).fill(tokenize(chunk.title)).flat(), ...tokenize(chunk.text)];
      const tf = new Map<string, number>();
      for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      return { chunk, tf, length: tokens.length, topic: (chunk.topicWords ?? []).flatMap(tokenize) };
    });
    this.avgLength = this.docs.reduce((s, d) => s + d.length, 0) / Math.max(1, this.docs.length);
  }

  /**
   * What the knowledge covers, one line per page: its title and its section
   * headings. Given to the model next to its prompt, so it knows what exists
   * and searches with the words the docs use: the search matches words, not
   * meaning, so a host's "transfer" finds nothing where the docs say "payout".
   * Built once; the sources only change with a new deploy.
   */
  contents(): string {
    if (this.contentsText !== undefined) return this.contentsText;
    const pages = new Map<string, { source: string; title: string; headings: string[] }>();
    for (const { chunk } of this.docs) {
      const [page = chunk.title, heading] = chunk.title.split(" › ");
      const key = `${chunk.source}|${page}`;
      const entry = pages.get(key) ?? { source: chunk.source, title: page, headings: [] };
      if (heading && !GENERIC_HEADINGS.has(heading.toLowerCase()) && !entry.headings.includes(heading)) {
        entry.headings.push(heading);
      }
      pages.set(key, entry);
    }
    const bySource = new Map<string, string[]>();
    for (const p of pages.values()) {
      const lines = bySource.get(p.source) ?? [];
      lines.push(`- ${p.title}${p.headings.length ? `: ${p.headings.join("; ")}` : ""}`);
      bySource.set(p.source, lines);
    }
    this.contentsText = [...bySource].map(([source, lines]) => `${source}:\n${lines.join("\n")}`).join("\n\n");
    return this.contentsText;
  }

  /** The passages of sections named as in contents(): "Page › Section", or a page for all of it. Sections named in full come first. */
  sections(titles: string[]): KnowledgeChunk[] {
    const plain = (s: string) => tokenize(s).join(" ");
    const wanted = new Set(titles.map(plain).filter(Boolean));
    const named = this.chunks.filter((c) => wanted.has(plain(c.title)));
    return [...new Set([...named, ...this.chunks.filter((c) => wanted.has(plain(c.title.split(" › ")[0]!)))])];
  }

  /**
   * The best passages for `query`. A passage must contain at least two of the
   * query's distinct words (one, for a one-word query): a single shared word
   * like "room" is not a match, and saying "nothing found" is better than a
   * near-miss the model then answers from.
   */
  search(query: string, limit = 3): SearchHit[] {
    const terms = [...new Set(tokenize(query))];
    if (terms.length === 0) return [];
    const needed = Math.min(2, terms.length);
    const n = this.docs.length;
    const hits: SearchHit[] = [];
    for (const d of this.docs) {
      let score = 0;
      let matched = 0;
      for (const t of terms) {
        const f = d.tf.get(t);
        if (!f) continue;
        matched++;
        const df = this.df.get(t) ?? 0;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        score += (idf * f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.length) / this.avgLength));
      }
      if (d.topic.length > 0 && !d.topic.some((t) => terms.includes(t))) score *= OFF_TOPIC_WEIGHT;
      if (matched >= needed) hits.push({ chunk: d.chunk, score, matched });
    }
    hits.sort((a, b) => b.score - a.score);
    // Drop the long tail: a passage far below the best one only adds noise.
    const best = hits[0]?.score ?? 0;
    // One passage per section: three pieces of the same section crowd out the
    // next-best section, and the model can search again for more.
    const seen = new Set<string>();
    return hits
      .filter((h) => {
        const key = `${h.chunk.url}|${h.chunk.title}`;
        if (h.score < best * 0.35 || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, limit);
  }
}
