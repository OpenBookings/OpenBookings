/**
 * Release notes: what hosts read in the changelog, from the PR that made the
 * change to the docs site that shows it.
 *
 * 1. Every pull request description has a `## Release note` section: one or more
 *    entries, each a `### Title` and a short text, or `None` when hosts won't
 *    notice the change. The release-note check (.github/workflows/release-note.yml)
 *    refuses a PR without one, and runs its text through the docs claims sweeps.
 * 2. When a release to production is approved, the release job collects the
 *    notes of every PR merged since the last release and publishes them as a
 *    GitHub Release named after the release version (scripts/publish-release.ts).
 * 3. The docs site reads those releases (lib/changelog.ts).
 *
 * The three share this file, so the format is written and read in one place.
 * It imports nothing, because the CI scripts run it without installing anything.
 */

export interface NoteEntry {
  title: string;
  /** Markdown. The first paragraph is the entry's summary. */
  body: string;
}

export type PrReleaseNote =
  | { kind: 'missing' }
  | { kind: 'none' }
  | { kind: 'entries'; entries: NoteEntry[] }
  | { kind: 'invalid'; problems: string[] };

export const RELEASE_NOTE_HEADING = 'Release note';
export const MAX_TITLE_LENGTH = 80;

const START = '<!-- release-notes:start -->';
const END = '<!-- release-notes:end -->';

function normalise(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/**
 * Removes HTML comments, the template's instructions. Repeated until nothing
 * changes, so a comment rebuilt from the pieces of others (`<!<!---->--`) goes
 * too, and an unclosed `<!--` hides the rest, as it does on GitHub.
 */
function stripComments(text: string): string {
  let current = text;
  let previous;
  do {
    previous = current;
    current = current.replace(/<!--[\s\S]*?-->/g, '');
  } while (current !== previous);
  return current.replace(/<!--[\s\S]*$/, '');
}

/** The `## Release note` section of a PR description, comments removed. */
function releaseNoteSection(prBody: string): string | undefined {
  const lines = normalise(prBody).split('\n');
  const start = lines.findIndex((line) =>
    new RegExp(`^##\\s+${RELEASE_NOTE_HEADING}\\s*$`, 'i').test(line.trim()),
  );
  if (start === -1) return undefined;

  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^##\s/.test(line));
  return stripComments((end === -1 ? rest : rest.slice(0, end)).join('\n')).trim();
}

/** Splits markdown on lines starting with `marker` (`###` or `##`) into titled entries. */
function splitEntries(text: string, marker: string): { before: string; entries: NoteEntry[] } {
  const heading = new RegExp(`^${marker}\\s+(.*)$`);
  const entries: NoteEntry[] = [];
  const before: string[] = [];
  let current: { title: string; lines: string[] } | undefined;

  for (const line of text.split('\n')) {
    const match = heading.exec(line);
    if (match) {
      if (current) entries.push({ title: current.title, body: current.lines.join('\n').trim() });
      current = { title: match[1].trim(), lines: [] };
    } else if (current) {
      current.lines.push(line);
    } else {
      before.push(line);
    }
  }
  if (current) entries.push({ title: current.title, body: current.lines.join('\n').trim() });

  return { before: before.join('\n').trim(), entries };
}

/** Dependabot's own pull requests need no release note. Its exact identity, not a name match. */
export function isDependabot(author: { login: string; is_bot?: boolean }): boolean {
  return author.login === 'dependabot[bot]' || (author.login === 'app/dependabot' && author.is_bot === true);
}

/**
 * Whether a merged pull request's description changed after it merged. Its
 * note was checked (format and claims) only while it was open, so an edit made
 * later has not been checked or reviewed, and is not published.
 */
export function editedAfterMerge(pr: { mergedAt: string | null; lastEditedAt: string | null }): boolean {
  if (!pr.mergedAt || !pr.lastEditedAt) return false;
  return new Date(pr.lastEditedAt).getTime() > new Date(pr.mergedAt).getTime();
}

/** Reads the release note out of a pull request description. */
export function parsePrReleaseNote(prBody: string | null | undefined): PrReleaseNote {
  const section = releaseNoteSection(prBody ?? '');
  if (!section) return { kind: 'missing' };

  const { before, entries } = splitEntries(section, '###');
  if (entries.length === 0) {
    if (/^none\b/i.test(section)) return { kind: 'none' };
    return {
      kind: 'invalid',
      problems: ['Start each entry with a "### " title line, or write "None" if hosts won\'t notice the change.'],
    };
  }

  const problems: string[] = [];
  if (before) problems.push('There is text above the first "### " title. Move it into an entry or remove it.');
  for (const [i, entry] of entries.entries()) {
    const name = entry.title ? `"${entry.title}"` : `Entry ${i + 1}`;
    if (!entry.title) problems.push(`${name} has an empty title.`);
    if (entry.title.length > MAX_TITLE_LENGTH)
      problems.push(`${name} has a title longer than ${MAX_TITLE_LENGTH} characters.`);
    if (!entry.body) problems.push(`${name} has no text under its title.`);
    if (/^#{1,2}\s/m.test(entry.body))
      problems.push(`${name} has a "#" or "##" heading in its text. Use "####" for a heading inside an entry.`);
  }
  return problems.length > 0 ? { kind: 'invalid', problems } : { kind: 'entries', entries };
}

/** The markdown a release note's text is checked as, by the docs claims sweeps. */
export function releaseNoteText(entries: NoteEntry[]): string {
  return entries.map((entry) => `## ${entry.title}\n\n${entry.body}`).join('\n\n');
}

/**
 * The body of a GitHub Release: the host-facing entries between two markers
 * (which the docs site reads), then the pull requests it contains.
 */
export function formatReleaseBody(
  entries: NoteEntry[],
  pullRequests: number[],
): string {
  const parts: string[] = [];
  if (entries.length > 0) {
    parts.push(START, releaseNoteText(entries), END);
  } else {
    parts.push('No changes for hosts in this release.');
  }
  if (pullRequests.length > 0) {
    parts.push(`Pull requests: ${pullRequests.map((n) => `#${n}`).join(', ')}`);
  }
  return parts.join('\n\n') + '\n';
}

/** The host-facing entries of a GitHub Release body. Empty when it has none. */
export function parseReleaseBody(body: string | null | undefined): NoteEntry[] {
  const text = normalise(body ?? '');
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start === -1 || end === -1 || end < start) return [];

  const { entries } = splitEntries(text.slice(start + START.length, end).trim(), '##');
  return entries.filter((entry) => entry.title && entry.body);
}

/** The first paragraph of an entry, without markdown syntax: its summary. */
export function summaryOf(body: string): string {
  const first = normalise(body).trim().split(/\n\s*\n/)[0] ?? '';
  return first
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|`)/g, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A distinct URL fragment for each title, in order: "fix", "fix-2", and "fix-2-2" for a later "Fix 2". */
export function uniqueSlugs(titles: string[]): string[] {
  const used = new Set<string>();
  return titles.map((title) => {
    const base = slugify(title);
    let slug = base;
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    return slug;
  });
}

/** A URL fragment for an entry's title. */
export function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'entry'
  );
}
