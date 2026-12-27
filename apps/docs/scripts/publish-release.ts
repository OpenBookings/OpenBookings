/**
 * Publishes a GitHub Release for an approved release to production, with the
 * release notes of every pull request merged since the last one. The docs
 * changelog reads these releases (lib/changelog.ts).
 *
 *   bun scripts/publish-release.ts <sha> <version> [--since <ref>] [--dry-run]
 *
 * Run by the release job in .github/workflows/ci.yml after production is on
 * <sha>, with GH_TOKEN (contents: write) and GH_REPO, in a full clone.
 *
 * "Since the last one" is the newest published GitHub Release: a merge whose
 * release was never approved, or whose publish failed, is picked up by the next
 * one. With no release yet, only <sha>'s own pull request is included.
 * `--since` overrides the starting point; `--dry-run` prints the body instead.
 *
 * A note edited after its pull request merged is left out with a warning: it
 * was checked and reviewed only while the pull request was open. To change a
 * published note, edit the GitHub Release itself.
 */
import { $ } from 'bun';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  editedAfterMerge,
  formatReleaseBody,
  isDependabot,
  parsePrReleaseNote,
  type NoteEntry,
} from '../lib/release-notes';

/** A release spanning more merges than this means the starting point is wrong. */
const MAX_COMMITS = 60;

const args = Bun.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const dryRun = args.includes('--dry-run');
const [sha, version] = args.filter((arg, i) => !arg.startsWith('--') && args[i - 1] !== '--since');

if (!sha || !/^[0-9a-f]{7,40}$/.test(sha) || !version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('usage: bun scripts/publish-release.ts <sha> <version> [--since <ref>] [--dry-run]');
  process.exit(2);
}

const exists = await $`gh release view ${version} --json tagName`.quiet().nothrow();
if (exists.exitCode === 0) {
  console.log(`Release ${version} already exists: nothing to do.`);
  process.exit(0);
}

const since =
  flag('--since') ??
  (
    await $`gh release list --exclude-drafts --exclude-pre-releases --limit 1 --json tagName --jq ${'.[0].tagName // ""'}`.text()
  ).trim();

const commits = since
  ? (await $`git log --first-parent --format=%H ${`${since}..${sha}`}`.text()).split('\n').filter(Boolean)
  : [sha];
console.log(
  since ? `Since ${since}: ${commits.length} commit(s) on main.` : 'No earlier release: this commit only.',
);
if (commits.length > MAX_COMMITS) {
  console.log(`::error::${commits.length} commits since ${since}; expected at most ${MAX_COMMITS}. Not publishing.`);
  process.exit(1);
}

// Newest first, as the commits are, each pull request once.
const pullRequests: number[] = [];
for (const commit of commits) {
  const numbers = (await $`gh api ${`repos/{owner}/{repo}/commits/${commit}/pulls`} --jq ${'.[] | select(.merged_at != null) | .number'}`.text())
    .split('\n')
    .filter(Boolean)
    .map(Number);
  for (const n of numbers) if (!pullRequests.includes(n)) pullRequests.push(n);
}

const entries: NoteEntry[] = [];
for (const n of pullRequests) {
  const pr = (await $`gh pr view ${n} --json body,author,mergedAt`.json()) as {
    body: string;
    author: { login: string; is_bot?: boolean };
    mergedAt: string | null;
  };
  if (isDependabot(pr.author)) {
    console.log(`#${n}: Dependabot, nothing for hosts.`);
    continue;
  }
  const lastEditedAt = (
    await $`gh api graphql -F number=${n} -f query=${'query($owner: String!, $repo: String!, $number: Int!) { repository(owner: $owner, name: $repo) { pullRequest(number: $number) { lastEditedAt } } }'} -F owner={owner} -F repo={repo} --jq ${'.data.repository.pullRequest.lastEditedAt // ""'}`.text()
  ).trim();
  if (editedAfterMerge({ mergedAt: pr.mergedAt, lastEditedAt: lastEditedAt || null })) {
    console.log(`::warning::#${n}'s description was edited after it merged, so its note is unchecked and left out of ${version}. Add it to the GitHub Release by hand if it is right.`);
    continue;
  }
  const note = parsePrReleaseNote(pr.body);
  if (note.kind === 'entries') {
    entries.push(...note.entries);
    console.log(`#${n}: ${note.entries.map((e) => e.title).join('; ')}`);
  } else if (note.kind === 'none') {
    console.log(`#${n}: nothing for hosts.`);
  } else {
    console.log(`::warning::#${n} has no usable release note (${note.kind}); it is left out of ${version}.`);
  }
}

const body = formatReleaseBody(entries, pullRequests);
if (dryRun) {
  console.log(`\n--- ${version} (dry run) ---\n${body}`);
  process.exit(0);
}

const notesFile = join(mkdtempSync(join(tmpdir(), 'release-')), 'notes.md');
writeFileSync(notesFile, body);
// Not "latest" yet: self-host-images.yml marks it once people can install it.
await $`gh release create ${version} --target ${sha} --title ${version} --notes-file ${notesFile} --latest=false`;
console.log(`Published release ${version} with ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} for hosts.`);
