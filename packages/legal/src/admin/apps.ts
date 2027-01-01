/** A running app, the rows of policy-rules.ts it knows and the legal texts it shows from the database. Null: no answer about that. */
export type RunningApp = { app: string; policyVersions: string[] | null; fromDatabase: string[] | null };

const names = (value: unknown) => (Array.isArray(value) ? value.map(String) : null);

/** Asks what runs now, not what is in the repo: CI deploys only the apps a change touches. */
export function runningApps(urls: Record<string, string | undefined>, get: typeof fetch = fetch): Promise<RunningApp[]> {
  return Promise.all(
    Object.entries(urls).map(async ([app, url]) => {
      try {
        if (!url) return { app, policyVersions: null, fromDatabase: null };
        const response = await get(url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
        const health = (response.ok ? await response.json() : {}) as { policyVersions?: unknown; legalFromDatabase?: unknown };
        return { app, policyVersions: names(health.policyVersions), fromDatabase: names(health.legalFromDatabase) };
      } catch {
        return { app, policyVersions: null, fromDatabase: null };
      }
    }),
  );
}
