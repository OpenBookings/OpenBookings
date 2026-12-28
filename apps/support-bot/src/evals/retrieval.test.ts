import { describe, expect, it } from "bun:test";
import { loadKnowledge } from "../knowledge/sources";
import { evaluateRetrieval } from "./retrieval";
import { HOST_RETRIEVAL_SET, OFF_TOPIC_QUERIES } from "./retrieval-set";

/**
 * Retrieval quality over the real host knowledge, in CI. A change to the
 * search, the chunking or the docs that makes questions land on the wrong
 * page fails here, with the queries that moved.
 *
 * The floors sit a little under what the search scores today (Recall@3 0.95,
 * MRR 0.86 on 43 queries), so a real regression fails and a reworded docs
 * page doesn't. Raise them when the search improves; don't lower them to get
 * a change through without looking at the queries that failed.
 */
const FLOORS = { recallAt3: 0.9, mrr: 0.8 };

const knowledge = loadKnowledge({ docs: "https://docs.example", web: "https://web.example", business: "https://biz.example" });

describe("retrieval eval (host)", () => {
  const report = evaluateRetrieval(knowledge.host, HOST_RETRIEVAL_SET, 3, 10);
  const misses = report.cases
    .filter((c) => c.rank === null || c.rank > 3)
    .map((c) => `${c.query} → rank ${c.rank ?? "none"}; top 3: ${c.top.join(" | ")}`);

  it(`finds a right passage in the top 3 for at least ${FLOORS.recallAt3 * 100}% of questions`, () => {
    if (report.recallAtK < FLOORS.recallAt3) throw new Error(`Recall@3 ${report.recallAtK.toFixed(3)}; misses:\n${misses.join("\n")}`);
  });

  it(`ranks the first right passage high (MRR ≥ ${FLOORS.mrr})`, () => {
    if (report.mrr < FLOORS.mrr) throw new Error(`MRR ${report.mrr.toFixed(3)}; misses:\n${misses.join("\n")}`);
  });

  it("labels only pages that exist, so a moved page fails here and not silently", () => {
    for (const { expect: labels } of HOST_RETRIEVAL_SET) {
      for (const label of labels) {
        const exists = knowledge.host.chunks.some((c) => c.url.includes(`/${label}`) || c.title.startsWith(label));
        expect(exists ? label : `missing: ${label}`).toBe(label);
      }
    }
  });

  it("returns nothing for questions outside OpenBookings", () => {
    for (const q of OFF_TOPIC_QUERIES) expect({ q, hits: knowledge.host.search(q).length }).toEqual({ q, hits: 0 });
  });
});
