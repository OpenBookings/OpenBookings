/**
 * The changelog timeline, adapted from Fumadocs' changelog integration
 * (`npx @fumadocs/cli add changelog`): entries grouped by month on a line, each
 * with its date, title and summary. Entries come from GitHub Releases (see
 * lib/changelog.ts); each links to its place on the release's page.
 */
import Link from 'next/link';
import { Suspense } from 'react';
import { createMarkdownRenderer } from 'fumadocs-core/content/md';
import { remarkGfm } from 'fumadocs-core/mdx-plugins/remark-gfm';
import defaultMdxComponents from 'fumadocs-ui/mdx';
import type { ChangelogEntry } from '@/lib/changelog';

const monthFormat = new Intl.DateTimeFormat('en-GB', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const dayFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
export const fullDateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

// Raw HTML in a release note is dropped (remark-rehype's default), so a note
// renders as plain Markdown only.
const { Markdown } = createMarkdownRenderer({ remarkPlugins: [remarkGfm] });

/** An entry's Markdown, with the docs' own typography and components. */
export function ChangelogMarkdown({ children }: { children: string }) {
  return (
    <Suspense>
      <Markdown async components={defaultMdxComponents}>
        {children}
      </Markdown>
    </Suspense>
  );
}

/** Entries must already be sorted newest first (see `changelogEntries`). */
export function ChangelogTimeline({ entries }: { entries: ChangelogEntry[] }) {
  if (entries.length === 0) {
    return (
      <p className="font-body text-fd-muted-foreground text-sm">
        Nothing here yet. Changes show up here once they are released.
      </p>
    );
  }

  const months = new Map<string, ChangelogEntry[]>();
  for (const entry of entries) {
    const month = monthFormat.format(entry.date);
    const items = months.get(month);
    if (items) items.push(entry);
    else months.set(month, [entry]);
  }

  return (
    <div className="flex flex-col gap-8">
      {Array.from(months, ([month, items]) => (
        <section key={month} aria-label={month}>
          <h2 className="font-body bg-fd-background/80 text-fd-muted-foreground sticky top-14 z-1 py-4 text-xs tracking-[0.22em] uppercase backdrop-blur-sm">
            {month}
          </h2>
          <ol className="ms-3 border-s ps-6">
            {items.map((entry) => (
              <ChangelogItem key={entry.id} entry={entry} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

function ChangelogItem({ entry }: { entry: ChangelogEntry }) {
  return (
    <li className="pb-10 last:pb-0">
      <time
        dateTime={isoDay(entry.date)}
        className="font-body text-fd-muted-foreground relative block text-xs tabular-nums"
      >
        <span
          aria-hidden
          className="bg-fd-foreground absolute -start-6 top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full rtl:translate-x-1/2"
        />
        {dayFormat.format(entry.date)}
      </time>
      <h3 className="font-display text-fd-foreground mt-2 text-2xl tracking-[-0.01em]">
        <Link href={entry.href} className="hover:underline hover:underline-offset-4">
          {entry.title}
        </Link>
      </h3>
      <p className="font-body text-fd-muted-foreground mt-2 max-w-[60ch] text-sm leading-relaxed">
        {entry.summary}
      </p>
      <Link
        href={entry.href}
        className="group font-body text-fd-foreground mt-3 inline-block text-sm"
        aria-label={`Read more: ${entry.title}`}
      >
        Read more
        <span
          aria-hidden
          className="ml-1.5 inline-block transition-transform duration-300 ease-out group-hover:translate-x-1"
        >
          →
        </span>
      </Link>
    </li>
  );
}

/** The newest few entries, for the home page. */
export function LatestChanges({ entries }: { entries: ChangelogEntry[] }) {
  return (
    <ul className="border-fd-border divide-fd-border divide-y border-y">
      {entries.map((entry) => (
        <li key={entry.id}>
          <Link
            href={entry.href}
            className="group hover:bg-fd-accent/40 focus-visible:outline-fd-ring grid gap-x-8 gap-y-1 px-1 py-5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 sm:grid-cols-[9rem_1fr]"
          >
            <time
              dateTime={isoDay(entry.date)}
              className="font-body text-fd-muted-foreground pt-1 text-xs tabular-nums"
            >
              {fullDateFormat.format(entry.date)}
            </time>
            <span>
              <span className="font-display text-fd-foreground text-xl tracking-[-0.01em]">
                {entry.title}
                <span
                  aria-hidden
                  className="text-fd-muted-foreground ml-2 inline-block transition-transform duration-300 ease-out group-hover:translate-x-1"
                >
                  →
                </span>
              </span>
              <span className="font-body text-fd-muted-foreground mt-1 block max-w-[60ch] text-sm leading-relaxed">
                {entry.summary}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
