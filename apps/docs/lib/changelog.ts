/**
 * The changelog on the docs site: the host-facing entries of the project's
 * GitHub Releases, which the release job publishes when a release to
 * production is approved (see lib/release-notes.ts for the whole flow).
 *
 * The repository is public, so the releases are read without a token. Pages
 * that show them are regenerated every CHANGELOG_REVALIDATE_SECONDS, so a new
 * release appears without rebuilding the docs.
 */
import { gitConfig } from './shared';
import { parseReleaseBody, summaryOf, uniqueSlugs } from './release-notes';

export const CHANGELOG_REVALIDATE_SECONDS = 900;

/**
 * GitHub returns releases 100 at a time, newest first. The changelog reads up
 * to this many pages; a release page further back is still found by its tag
 * (`getRelease`). Each page is one request per revalidation, against GitHub's
 * 60 an hour without a token.
 */
const PER_PAGE = 100;
const MAX_PAGES = 5;

export interface ChangelogEntry {
  /** unique across the changelog: the release version and the title's slug */
  id: string;
  slug: string;
  title: string;
  summary: string;
  /** Markdown */
  body: string;
  version: string;
  date: Date;
  /** the entry on its release's page */
  href: string;
}

export interface ChangelogRelease {
  version: string;
  date: Date;
  /** the release on GitHub */
  url: string;
  entries: ChangelogEntry[];
}

/** The fields of GitHub's release object this reads. */
export interface GitHubRelease {
  tag_name: string;
  html_url: string;
  body: string | null;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
}

export function releasePath(version: string): string {
  return `/changelog/${encodeURIComponent(version)}`;
}

/** Published releases that have entries for hosts, newest first. */
export function toChangelog(releases: GitHubRelease[]): ChangelogRelease[] {
  return releases
    .filter((release) => !release.draft && !release.prerelease && release.published_at)
    .map((release) => {
      const version = release.tag_name;
      const date = new Date(release.published_at!);
      const notes = parseReleaseBody(release.body);
      const slugs = uniqueSlugs(notes.map((entry) => entry.title));
      const entries = notes.map((entry, i) => {
        const slug = slugs[i];
        return {
          id: `${version}-${slug}`,
          slug,
          title: entry.title,
          summary: summaryOf(entry.body),
          body: entry.body,
          version,
          date,
          href: `${releasePath(version)}#${slug}`,
        };
      });
      return { version, date, url: release.html_url, entries };
    })
    .filter((release) => release.entries.length > 0)
    .sort((a, b) => b.date.getTime() - a.date.getTime());
}

const RELEASES_API = `https://api.github.com/repos/${gitConfig.user}/${gitConfig.repo}/releases`;

async function github(url: string): Promise<Response> {
  return fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'openbookings-docs',
    },
    next: { revalidate: CHANGELOG_REVALIDATE_SECONDS },
  });
}

/**
 * During `next build` a failed request gives an empty result rather than a
 * failed build; at run time it throws, so Next keeps serving the last good
 * page instead of caching an empty one.
 */
async function orEmptyDuringBuild<T>(load: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (process.env.NEXT_PHASE === 'phase-production-build') {
      console.warn(`Changelog left empty in this build: ${String(error)}`);
      return empty;
    }
    throw error;
  }
}

/** The changelog from GitHub: up to MAX_PAGES pages of releases. */
export async function getChangelog(): Promise<ChangelogRelease[]> {
  return orEmptyDuringBuild(async () => {
    const releases: GitHubRelease[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const response = await github(`${RELEASES_API}?per_page=${PER_PAGE}&page=${page}`);
      if (!response.ok) throw new Error(`GitHub releases: HTTP ${response.status}`);
      const batch = (await response.json()) as GitHubRelease[];
      releases.push(...batch);
      if (batch.length < PER_PAGE) break;
    }
    return toChangelog(releases);
  }, []);
}

/** One release by its version, however old. Undefined when it doesn't exist or has nothing for hosts. */
export async function getRelease(version: string): Promise<ChangelogRelease | undefined> {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return undefined;
  return orEmptyDuringBuild(async () => {
    const response = await github(`${RELEASES_API}/tags/${version}`);
    if (response.status === 404) return undefined;
    if (!response.ok) throw new Error(`GitHub release ${version}: HTTP ${response.status}`);
    return toChangelog([(await response.json()) as GitHubRelease])[0];
  }, undefined);
}

/** Every entry across releases, newest first. */
export function changelogEntries(releases: ChangelogRelease[]): ChangelogEntry[] {
  return releases.flatMap((release) => release.entries);
}
