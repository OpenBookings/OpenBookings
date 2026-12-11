import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChangelogMarkdown, fullDateFormat, isoDay } from '@/components/changelog';
import { getChangelog, type ChangelogRelease } from '@/lib/changelog';

// Must be a literal for Next; keep it equal to CHANGELOG_REVALIDATE_SECONDS.
export const revalidate = 900;

async function findRelease(params: Promise<{ version: string }>) {
  const { version } = await params;
  const wanted = decodeURIComponent(version);
  return (await getChangelog()).find((release) => release.version === wanted);
}

/** One entry: the page's title. Several: each its own section. */
function heading(release: ChangelogRelease): string {
  return release.entries.length === 1
    ? release.entries[0].title
    : `What changed on ${fullDateFormat.format(release.date)}`;
}

export default async function ReleasePage(props: PageProps<'/changelog/[version]'>) {
  const release = await findRelease(props.params);
  if (!release) notFound();

  const single = release.entries.length === 1;

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-6 pt-24 pb-28">
      <Link
        href="/changelog"
        className="group font-body text-fd-muted-foreground hover:text-fd-foreground text-sm transition-colors"
      >
        <span
          aria-hidden
          className="mr-1.5 inline-block transition-transform duration-300 ease-out group-hover:-translate-x-1"
        >
          ←
        </span>
        Changelog
      </Link>
      <article className="mt-10">
        <p className="font-body text-fd-muted-foreground text-xs tracking-[0.22em] uppercase">
          <time dateTime={isoDay(release.date)}>{fullDateFormat.format(release.date)}</time>
          <span aria-hidden> · </span>
          <a href={release.url} className="hover:text-fd-foreground transition-colors">
            Release {release.version}
          </a>
        </p>
        <h1
          id={single ? release.entries[0].slug : undefined}
          className="font-display text-fd-foreground mt-4 text-[clamp(2rem,4.5vw,3rem)] leading-[1.05] tracking-[-0.02em] text-balance"
        >
          {heading(release)}
        </h1>
        {release.entries.map((entry) => (
          <section
            key={entry.id}
            id={single ? undefined : entry.slug}
            className="border-fd-border mt-10 scroll-mt-24 border-t pt-10"
          >
            {!single && (
              <h2 className="font-display text-fd-foreground mb-6 text-2xl tracking-[-0.01em]">
                {entry.title}
              </h2>
            )}
            <div className="prose">
              <ChangelogMarkdown>{entry.body}</ChangelogMarkdown>
            </div>
          </section>
        ))}
      </article>
    </main>
  );
}

export async function generateStaticParams() {
  return (await getChangelog()).map((release) => ({ version: release.version }));
}

export async function generateMetadata(
  props: PageProps<'/changelog/[version]'>,
): Promise<Metadata> {
  const release = await findRelease(props.params);
  if (!release) notFound();

  return {
    title: heading(release),
    description: release.entries[0].summary,
  };
}
