import { liteClient } from "algoliasearch/lite";
import { SELF_HOSTED } from "@openbookings/site-config";

export const ALGOLIA_INDEX_NAME = "cities-2";

type InstantSearchRequest = { indexName: string; params?: { query?: string } };

/** The one method InstantSearch calls, answered by this site's own /api/cities. */
const ownSearch = {
  async search(requests: InstantSearchRequest[]) {
    const results = await Promise.all(
      requests.map(async ({ indexName, params }) => {
        const query = params?.query ?? "";
        const response = query && (await fetch(`/api/cities?q=${encodeURIComponent(query)}`));
        const { hits } = response && response.ok ? ((await response.json()) as { hits: unknown[] }) : { hits: [] };
        return { index: indexName, query, params: "", hits, nbHits: hits.length, page: 0, nbPages: 1, hitsPerPage: 10, exhaustiveNbHits: true, processingTimeMS: 0 };
      }),
    );
    return { results };
  },
};

/** Algolia's client; only openbookings.co uses our index. */
export const algolia = liteClient("KVLTEZ2BF7", "4c2dfdc2007ec035fdef0b008196a19e");

/** What the destination box searches with. */
export const searchClient = SELF_HOSTED ? (ownSearch as unknown as typeof algolia) : algolia;
