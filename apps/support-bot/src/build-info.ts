import { readFileSync } from 'node:fs'

/**
 * What is running, served as JSON at the root endpoint: the OpenBookings
 * version, the commit the image was built from and that commit's date. The
 * image gets the commit and its date as build arguments (GIT_SHA,
 * GIT_COMMIT_DATE, see the Dockerfile and ci.yml); a local run has neither,
 * so those two are null.
 */
export type BuildInfo = {
  service: 'OpenBookings support bot'
  version: string | null
  /** Full SHA: the image tag in the registry is the same value. */
  commit: string | null
  /** The commit's date in UTC, ISO 8601. A rollback reports the date of the code it runs. */
  commitDate: string | null
}

/** The repository's version, from the root package.json (in the image at /app/package.json). */
function rootVersion(): string | null {
  try {
    const raw = readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')
    const version = (JSON.parse(raw) as { version?: unknown }).version
    return typeof version === 'string' && version.trim() ? version.trim() : null
  } catch {
    return null
  }
}

export function buildInfo(
  envVars: Record<string, string | undefined> = process.env,
  version: string | null = rootVersion(),
): BuildInfo {
  const sha = envVars.GIT_SHA?.trim()
  const date = envVars.GIT_COMMIT_DATE?.trim()
  const parsed = date ? new Date(date) : null
  return {
    service: 'OpenBookings support bot',
    version,
    commit: sha && /^[0-9a-f]{7,40}$/i.test(sha) ? sha.toLowerCase() : null,
    commitDate: parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null,
  }
}
