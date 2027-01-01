import type { Queryable } from "@openbookings/db";
import Link from "next/link";
import { legalTexts, listVersions } from "../read";
import type { LegalDocument as Document, LegalLocale, ListedVersion } from "../types";
import { LegalFrame } from "./LegalFrame";
import { LegalEmpty, type LegalSite } from "./LegalVersionPage";
import { effectiveMoment, LEGAL_STRINGS } from "./strings";

/** Every published version of a document, newest first. */
export async function LegalHistoryPage({ db, document, locale, site }: { db: Queryable; document: Document; locale: LegalLocale; site: LegalSite }) {
  const versions = await listVersions(db, document);
  const newest = versions.find((v) => v.status === "in_force") ?? versions[0];
  if (!newest) return <LegalEmpty locale={locale} backHref={site.backHref} />;

  const texts = await legalTexts(db, document, newest.version);
  const text = texts.find((t) => t.locale === locale) ?? texts[0]!;
  const t = LEGAL_STRINGS[locale];
  const base = site.base(locale);
  /** What a version replaced: the one before it that took effect. */
  const before = (i: number) => versions.slice(i + 1).find((v) => v.status !== "withdrawn");

  return (
    <LegalFrame
      locale={locale}
      backHref={site.backHref}
      languages={texts.map(({ locale: code }) => ({ locale: code, href: `${site.base(code)}/history` }))}
    >
      <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-white/30">{t.history}</p>
      <h1 className="font-serif mb-10 text-5xl font-bold tracking-tight text-white">
        <Link href={base}>{text.title}</Link>
      </h1>
      <ol className="divide-y divide-white/8">
        {versions.map((version, i) => (
          <HistoryRow key={version.version} version={version} previous={before(i)} base={base} locale={locale} />
        ))}
      </ol>
    </LegalFrame>
  );
}

function HistoryRow({ version, previous, base, locale }: { version: ListedVersion; previous?: ListedVersion; base: string; locale: LegalLocale }) {
  const t = LEGAL_STRINGS[locale];
  return (
    <li className="py-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <Link href={`${base}/v/${version.version}`} className="font-medium text-white underline underline-offset-2 decoration-white/30">
          {t.version} {version.version}
        </Link>
        <span className={version.status === "in_force" ? "text-sm font-medium text-white" : "text-sm text-white/50"}>{t.status[version.status]}</span>
      </div>
      <p className="mt-1 text-sm text-white/50">
        <time dateTime={version.effectiveAt.toISOString()}>{effectiveMoment(version.effectiveAt, locale)}</time>
        {version.changeType && <>&ensp;·&ensp;{t.changeType[version.changeType]}</>}
        {previous && (
          <>
            &ensp;·&ensp;
            <Link href={`${base}/compare/${previous.version}...${version.version}`} rel="nofollow" className="whitespace-nowrap text-white/70 underline underline-offset-2">
              {t.whatChanged}
              <span className="sr-only"> ({version.version})</span>
            </Link>
          </>
        )}
      </p>
      {version.summary && <p className="mt-2 text-white/70">{version.summary}</p>}
    </li>
  );
}
