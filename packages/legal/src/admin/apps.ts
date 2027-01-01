/** An app that applies rules, and the rows of policy-rules.ts it knows. Null: no usable answer. */
export type RunningApp = { app: string; policyVersions: string[] | null };

/** Asks what runs now, not what is in the repo: CI deploys only the apps a change touches. */
export function runningApps(urls: Record<string, string | undefined>, get: typeof fetch = fetch): Promise<RunningApp[]> {
  return Promise.all(
    Object.entries(urls).map(async ([app, url]) => {
      try {
        if (!url) return { app, policyVersions: null };
        const response = await get(url, { cache: "no-store", signal: AbortSignal.timeout(5000) });
        const { policyVersions } = (response.ok ? await response.json() : {}) as { policyVersions?: unknown };
        return { app, policyVersions: Array.isArray(policyVersions) ? policyVersions.map(String) : null };
      } catch {
        return { app, policyVersions: null };
      }
    }),
  );
}
