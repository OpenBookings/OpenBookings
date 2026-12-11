import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CHANGELOG_REVALIDATE_SECONDS,
  changelogEntries,
  toChangelog,
  type GitHubRelease,
} from './changelog';
import { formatReleaseBody } from './release-notes';

const release = (over: Partial<GitHubRelease>): GitHubRelease => ({
  tag_name: '2026.50.1',
  html_url: 'https://github.com/OpenBookings/OpenBookings/releases/tag/2026.50.1',
  body: formatReleaseBody([{ title: 'Find any booking', body: 'Search **all** bookings.\n\nMore.' }], [249]),
  draft: false,
  prerelease: false,
  published_at: '2026-12-07T16:40:00Z',
  ...over,
});

test('turns a release into entries that link to the release page', () => {
  const [first] = toChangelog([release({})]);
  expect(first.version).toBe('2026.50.1');
  expect(first.entries).toEqual([
    {
      id: '2026.50.1-find-any-booking',
      slug: 'find-any-booking',
      title: 'Find any booking',
      summary: 'Search all bookings.',
      body: 'Search **all** bookings.\n\nMore.',
      version: '2026.50.1',
      date: new Date('2026-12-07T16:40:00Z'),
      href: '/changelog/2026.50.1#find-any-booking',
    },
  ]);
});

test('leaves out drafts, pre-releases and releases with nothing for hosts', () => {
  expect(
    toChangelog([
      release({ draft: true }),
      release({ prerelease: true }),
      release({ published_at: null }),
      release({ body: formatReleaseBody([], [261]) }),
    ]),
  ).toEqual([]);
});

test('sorts newest first, and keeps two entries with one title apart', () => {
  const twice = formatReleaseBody(
    [
      { title: 'Fix', body: 'One.' },
      { title: 'Fix', body: 'Two.' },
      { title: 'Fix 2', body: 'Three.' },
    ],
    [1, 2],
  );
  const releases = toChangelog([
    release({ tag_name: '2026.49.3', published_at: '2026-12-01T10:00:00Z' }),
    release({ tag_name: '2026.50.2', published_at: '2026-12-08T10:00:00Z', body: twice }),
  ]);
  expect(releases.map((r) => r.version)).toEqual(['2026.50.2', '2026.49.3']);
  expect(changelogEntries(releases).map((e) => e.slug)).toEqual(['fix', 'fix-2', 'fix-2-2', 'find-any-booking']);
});

test('every page that shows the changelog revalidates as often as the changelog', () => {
  for (const page of ['page.tsx', 'changelog/page.tsx', 'changelog/[version]/page.tsx']) {
    const text = readFileSync(join(import.meta.dir, '../app/(home)', page), 'utf8');
    expect(text).toContain(`export const revalidate = ${CHANGELOG_REVALIDATE_SECONDS};`);
  }
});
