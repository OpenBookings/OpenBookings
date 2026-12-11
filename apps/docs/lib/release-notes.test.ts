import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  formatReleaseBody,
  parsePrReleaseNote,
  parseReleaseBody,
  slugify,
  summaryOf,
} from './release-notes';

const pr = (note: string) => `## What this changes

Something.

## Release note

<!-- For hosts: a ### title and a short text per change, or None. -->

${note}

## How it was tested

Ran it.
`;

describe('parsePrReleaseNote', () => {
  test('reads one entry', () => {
    expect(
      parsePrReleaseNote(pr('### Find any booking\n\nSearch by name or reference.\n\nMore detail.')),
    ).toEqual({
      kind: 'entries',
      entries: [{ title: 'Find any booking', body: 'Search by name or reference.\n\nMore detail.' }],
    });
  });

  test('reads several entries, and stops at the next ## section', () => {
    const note = parsePrReleaseNote(pr('### One\nFirst.\n\n### Two\nSecond.'));
    expect(note).toEqual({
      kind: 'entries',
      entries: [
        { title: 'One', body: 'First.' },
        { title: 'Two', body: 'Second.' },
      ],
    });
  });

  test('accepts None in any case, with or without a reason', () => {
    expect(parsePrReleaseNote(pr('None'))).toEqual({ kind: 'none' });
    expect(parsePrReleaseNote(pr('none, CI only'))).toEqual({ kind: 'none' });
  });

  test('is missing without the section, or when it holds only the template comment', () => {
    expect(parsePrReleaseNote('## What this changes\n\nStuff')).toEqual({ kind: 'missing' });
    expect(parsePrReleaseNote(pr(''))).toEqual({ kind: 'missing' });
    expect(parsePrReleaseNote(null)).toEqual({ kind: 'missing' });
  });

  test('reads Windows line endings, as GitHub stores edited descriptions', () => {
    const note = parsePrReleaseNote(pr('### Title\n\nText.').replace(/\n/g, '\r\n'));
    expect(note).toEqual({ kind: 'entries', entries: [{ title: 'Title', body: 'Text.' }] });
  });

  test('refuses a # heading inside an entry, which would split it on the release page', () => {
    expect(parsePrReleaseNote(pr('### Title\n\nText.\n\n# Big\n\nMore.')).kind).toBe('invalid');
  });

  test('refuses text without a ### title', () => {
    expect(parsePrReleaseNote(pr('Hosts can now search.')).kind).toBe('invalid');
  });

  test('refuses text above the first title, an empty body, and a long title', () => {
    const note = parsePrReleaseNote(pr(`Intro\n\n### Empty\n\n### ${'x'.repeat(81)}\nText.`));
    expect(note.kind).toBe('invalid');
    if (note.kind !== 'invalid') return;
    expect(note.problems).toHaveLength(3);
  });

  test('the PR template itself is missing a release note, so an untouched template fails', () => {
    const template = readFileSync(
      join(import.meta.dir, '../../../.github/pull_request_template.md'),
      'utf8',
    );
    expect(parsePrReleaseNote(template)).toEqual({ kind: 'missing' });
  });
});

describe('release body', () => {
  const entries = [
    { title: 'Find any booking', body: 'Search by **name** or [reference](/x).\n\n- More' },
    { title: 'Clearer reviews', body: 'One row to answer.' },
  ];

  test('round-trips the entries', () => {
    expect(parseReleaseBody(formatReleaseBody(entries, [249, 247]))).toEqual(entries);
  });

  test('keeps #### headings inside an entry', () => {
    const withHeading = [{ title: 'Search', body: 'Summary.\n\n#### By name\n\nType it.' }];
    expect(parseReleaseBody(formatReleaseBody(withHeading, [1]))).toEqual(withHeading);
  });

  test('lists the pull requests after the entries', () => {
    expect(formatReleaseBody(entries, [249, 247])).toContain('Pull requests: #249, #247');
  });

  test('says so when nothing changed for hosts, and the site reads no entries', () => {
    const body = formatReleaseBody([], [261]);
    expect(body).toContain('No changes for hosts');
    expect(parseReleaseBody(body)).toEqual([]);
  });

  test('ignores releases written without the markers', () => {
    expect(parseReleaseBody('## Something\n\nText')).toEqual([]);
    expect(parseReleaseBody(null)).toEqual([]);
  });
});

test('summaryOf takes the first paragraph as plain text', () => {
  expect(summaryOf('Search by **name** or [reference](/x), `OB-1`.\n\nMore.')).toBe(
    'Search by name or reference, OB-1.',
  );
});

test('slugify', () => {
  expect(slugify('Find any booking — from Réservations!')).toBe('find-any-booking-from-reservations');
  expect(slugify('!!!')).toBe('entry');
});
