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
import { parseReleaseBody, slugify, summaryOf } from './release-notes';

export const CHANGELOG_REVALIDATE_SECONDS = 900;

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
      const seen = new Map<string, number>();
      const entries = parseReleaseBody(release.body).map((entry) => {
        const base = slugify(entry.title);
        const count = (seen.get(base) ?? 0) + 1;
        seen.set(base, count);
        const slug = count === 1 ? base : `${base}-${count}`;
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

/**
 * The changelog from GitHub. During `next build` a failed request gives an
 * empty changelog rather than a failed build; at run time it throws, so Next
 * keeps serving the last good page instead of caching an empty one.
 */
export async function getChangelog(): Promise<ChangelogRelease[]> {
  try {
    const response = await fetch(
      `https://api.github.com/repos/${gitConfig.user}/${gitConfig.repo}/releases?per_page=100`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'openbookings-docs',
        },
        next: { revalidate: CHANGELOG_REVALIDATE_SECONDS },
      },
    );
    if (!response.ok) throw new Error(`GitHub releases: HTTP ${response.status}`);
    return toChangelog((await response.json()) as GitHubRelease[]);
  } catch (error) {
    if (process.env.NEXT_PHASE === 'phase-production-build') {
      console.warn(`Changelog left empty in this build: ${String(error)}`);
      return [];
    }
    throw error;
  }
}

/** Every entry across releases, newest first. */
export function changelogEntries(releases: ChangelogRelease[]): ChangelogEntry[] {
  return releases.flatMap((release) => release.entries);
}
