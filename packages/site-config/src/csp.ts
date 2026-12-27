type Env = Record<string, string | undefined>;

function origin(value: string | undefined): string | null {
  try {
    const url = new URL(value?.trim() ?? "");
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

/** The origins of the settings that hold a URL, each once, ready to go into a policy. */
export function originsOf(...values: (string | undefined)[]): string {
  return [...new Set(values.map(origin).filter((o) => o !== null))].join(" ");
}

/** A policy on one line, as a header needs it. */
export const oneLine = (policy: string) => policy.replace(/\s{2,}/g, " ").replace(/ ;/g, ";").trim();

/** The end of a self-hosted site's policy: a plain-http site (localhost) can't be upgraded to https. */
export const upgradeToHttps = (siteUrl: string | undefined) =>
  siteUrl?.startsWith("https://") ? "upgrade-insecure-requests;" : "";

type RoutesManifest = { headers?: { source: string; headers: { key: string; value: string }[] }[] };

/**
 * `next build` writes the headers from next.config into routes-manifest.json.
 * A self-host image is built before its operator's domains exist, so its start
 * script (self-host/start.ts) sets the two that depend on them here.
 * `includeSubDomains` is left out: the operator's other subdomains aren't ours.
 */
export function setSecurityHeaders<T extends RoutesManifest>(manifest: T, policy: string, siteUrl: string | undefined): T {
  let found = false;
  for (const { headers } of manifest.headers ?? []) {
    for (const header of headers) {
      if (header.key === "Content-Security-Policy") {
        header.value = policy;
        found = true;
      }
      if (header.key === "Strict-Transport-Security") header.value = siteUrl?.startsWith("https://") ? "max-age=63072000" : "max-age=0";
    }
  }
  // Without this, a change in Next's manifest would quietly serve the build's placeholder policy.
  if (!found) throw new Error("No Content-Security-Policy in routes-manifest.json");
  return manifest;
}
