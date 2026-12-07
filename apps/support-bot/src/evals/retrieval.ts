import type { KnowledgeChunk, KnowledgeIndex } from "../knowledge";
import type { RetrievalCase } from "./retrieval-set";

/** A passage answers a case when its link contains one of the expected paths, or its title starts with one. */
export function isRelevant(chunk: KnowledgeChunk, expect: string[]): boolean {
  return expect.some((e) => chunk.url.includes(`/${e}`) || chunk.title.startsWith(e));
}

export type CaseResult = { query: string; rank: number | null; top: string[] };

export type RetrievalReport = {
  cases: CaseResult[];
  /** Share of queries with a right passage among the first k (what the model sees: k = 3). */
  recallAtK: number;
  /** Mean of 1/rank of the first right passage within the first `depth`, 0 when none. */
  mrr: number;
};

/** Ranks every case's query and scores where the first right passage landed. */
export function evaluateRetrieval(index: KnowledgeIndex, cases: RetrievalCase[], k = 3, depth = 10): RetrievalReport {
  const results = cases.map(({ query, expect }) => {
    const hits = index.search(query, depth);
    const i = hits.findIndex((h) => isRelevant(h.chunk, expect));
    return { query, rank: i === -1 ? null : i + 1, top: hits.slice(0, k).map((h) => h.chunk.title) };
  });
  const recallAtK = results.filter((r) => r.rank !== null && r.rank <= k).length / results.length;
  const mrr = results.reduce((sum, r) => sum + (r.rank ? 1 / r.rank : 0), 0) / results.length;
  return { cases: results, recallAtK, mrr };
}
