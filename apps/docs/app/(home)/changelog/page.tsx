import type { Metadata } from 'next';
import { ChangelogTimeline } from '@/components/changelog';
import { changelogEntries, getChangelog } from '@/lib/changelog';

// Must be a literal for Next; keep it equal to CHANGELOG_REVALIDATE_SECONDS.
export const revalidate = 900;

export const metadata: Metadata = {
  title: 'Changelog',
  description: 'What changed in OpenBookings, newest first.',
};

export default async function ChangelogPage() {
  const entries = changelogEntries(await getChangelog());

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-6 pt-24 pb-28">
      <p className="font-body text-fd-foreground/70 text-xs tracking-[0.22em] uppercase">
        OpenBookings · Changelog
      </p>
      <h1 className="font-display text-fd-foreground mt-6 text-[clamp(2.2rem,5vw,3.5rem)] leading-[1] tracking-[-0.02em]">
        What changed
      </h1>
      <p className="font-body text-fd-muted-foreground mt-5 max-w-[46ch] text-lg leading-relaxed">
        New features and changes in OpenBookings, newest first.
      </p>
      <div className="mt-14">
        <ChangelogTimeline entries={entries} />
      </div>
    </main>
  );
}
