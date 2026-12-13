import { purgePropertyPageBySlug } from "@/lib/purge-property-page";

/** How many hotel pages are refreshed at once. Each refresh calls Redis, the guest app and Cloudflare. */
export const REFRESH_CONCURRENCY = 4;

export type RefreshDeps = {
  refresh?: (slug: string) => Promise<void>;
  log?: (message: string, error: unknown) => void;
  limit?: number;
};

/**
 * Runs `run` over `items`, at most `limit` at a time, and waits for all of
 * them. Every result is settled, in the order of `items`: one failure never
 * stops the rest.
 */
export async function settleBounded<T>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<unknown>,
): Promise<PromiseSettledResult<unknown>[]> {
  const results: PromiseSettledResult<unknown>[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      [results[i]] = await Promise.allSettled([run(items[i]!)]);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

/**
 * Refreshes the guest pages of the organisation's hotels after its company
 * details changed in Billing: they show the legal name, address and numbers.
 * Meant for `after()`, so the save never waits for it. A failure is logged
 * and costs a stale page until the cache's TTL, nothing more.
 */
export async function refreshGuestPages(slugs: readonly string[], deps: RefreshDeps = {}): Promise<void> {
  const refresh = deps.refresh ?? purgePropertyPageBySlug;
  const log = deps.log ?? ((message, error) => console.error(message, error instanceof Error ? error.message : error));
  const results = await settleBounded(slugs, deps.limit ?? REFRESH_CONCURRENCY, refresh);
  results.forEach((result, i) => {
    if (result.status === "rejected") log(`[billing] refreshing the page of ${slugs[i]} failed:`, result.reason);
  });
}
