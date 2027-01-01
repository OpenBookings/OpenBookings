import { documentsFromDatabase } from '@openbookings/legal/source'
import { POLICY_VERSIONS } from '@openbookings/pricing'

/**
 * What is running, served as JSON at the root endpoint: the release version,
 * the commit the image was built from and that commit's date. The image gets
 * all three as build arguments (RELEASE_VERSION, GIT_SHA, GIT_COMMIT_DATE, see
 * the Dockerfile and ci.yml); a local run has none of them, so they are null.
 */
export type BuildInfo = {
  service: 'OpenBookings support bot'
  /**
   * YEAR.WEEK.N in Tesla's style: the ISO week of the commit (UTC) and which
   * merge to main it is in that week. Worked out from git history by
   * .github/scripts/release-version.sh, so it goes up with every merge.
   */
  version: string | null
  /** Full SHA: the image tag in the registry is the same value. */
  commit: string | null
  /** The commit's date in UTC, ISO 8601. A rollback reports the date of the code it runs. */
  commitDate: string | null
  /** The cancellation rules it knows: the admin console checks this before a legal release that needs them. */
  policyVersions: readonly string[]
  /** The legal texts it reads from the database: checked there too. */
  legalFromDatabase: readonly string[]
}

const RELEASE_VERSION = /^\d{4}\.([1-9]|[1-4]\d|5[0-3])\.[1-9]\d*$/

export function buildInfo(envVars: Record<string, string | undefined> = process.env): BuildInfo {
  const version = envVars.RELEASE_VERSION?.trim()
  const sha = envVars.GIT_SHA?.trim()
  const date = envVars.GIT_COMMIT_DATE?.trim()
  const parsed = date ? new Date(date) : null
  return {
    service: 'OpenBookings support bot',
    version: version && RELEASE_VERSION.test(version) ? version : null,
    commit: sha && /^[0-9a-f]{7,40}$/i.test(sha) ? sha.toLowerCase() : null,
    commitDate: parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null,
    policyVersions: POLICY_VERSIONS,
    legalFromDatabase: documentsFromDatabase(),
  }
}
