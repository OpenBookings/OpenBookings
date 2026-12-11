/**
 * Checks a pull request's `## Release note` (see lib/release-notes.ts), for
 * .github/workflows/release-note.yml.
 *
 *   bun scripts/check-release-note.ts <pr-number> <out-file>
 *
 * Reads the description with `gh` (GH_TOKEN, GH_REPO), so an edited
 * description is checked as it is now. Writes the note's text to <out-file>
 * (empty for "None") for the docs claims sweeps, and fails with the problems
 * when the note is missing or malformed. Dependabot's pull requests need none.
 */
import { $ } from 'bun';
import { writeFileSync } from 'node:fs';
import { isDependabot, parsePrReleaseNote, RELEASE_NOTE_HEADING, releaseNoteText } from '../lib/release-notes';

const [number, outFile] = Bun.argv.slice(2);
if (!number || !/^\d+$/.test(number) || !outFile) {
  console.error('usage: bun scripts/check-release-note.ts <pr-number> <out-file>');
  process.exit(2);
}

const pr = (await $`gh pr view ${number} --json body,author`.json()) as {
  body: string;
  author: { login: string; is_bot?: boolean };
};

writeFileSync(outFile, '');

if (isDependabot(pr.author)) {
  console.log(`#${number} is from Dependabot: no release note needed.`);
  process.exit(0);
}

const note = parsePrReleaseNote(pr.body);
const howTo = `Add a "## ${RELEASE_NOTE_HEADING}" section to the description of #${number}: a "### " title and a short text per change for hosts, or "None". The pull request template shows how.`;

switch (note.kind) {
  case 'none':
    console.log(`#${number}: release note "None", nothing for the changelog.`);
    break;
  case 'entries':
    writeFileSync(outFile, releaseNoteText(note.entries) + '\n');
    console.log(`#${number}: ${note.entries.length} changelog entr${note.entries.length === 1 ? 'y' : 'ies'}:`);
    for (const entry of note.entries) console.log(`  - ${entry.title}`);
    break;
  case 'missing':
    console.log(`::error title=Release note missing::${howTo}`);
    process.exit(1);
  case 'invalid':
    for (const problem of note.problems) console.log(`::error title=Release note::${problem}`);
    process.exit(1);
}
