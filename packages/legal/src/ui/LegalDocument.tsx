import Link from "next/link";
import type { ReactNode } from "react";
import type { LegalLocale, LegalText, VersionStatus } from "../types";
import { LegalFrame } from "./LegalFrame";
import { effectiveMoment, LEGAL_LOCALE_TAGS, LEGAL_STRINGS } from "./strings";

function formatDate(iso: string, locale: LegalLocale): string {
  return new Intl.DateTimeFormat(LEGAL_LOCALE_TAGS[locale], {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${iso}T00:00:00Z`));
}

/** The page around a legal text, in both apps. */
export function LegalDocument({
  title,
  version,
  locale,
  dates,
  status,
  translationStatus,
  currentHref,
  authoritativeHref,
  archivedReason,
  backHref,
  languages = [],
  upcoming,
  historyHref,
  children,
}: {
  title: string;
  version: string;
  /** The locale actually rendered, which may differ from the one requested. */
  locale: LegalLocale;
  /** From the repo's registry, or the moment in the database. */
  dates: { lastUpdated: string; effectiveFrom: string } | { effectiveAt: Date };
  status: VersionStatus;
  translationStatus: LegalText["translationStatus"];
  /** The version in force, for the notice on an old one. */
  currentHref: string;
  /** The same version in the language that counts, for a draft translation. */
  authoritativeHref?: string;
  /** Why an old version is still published, after "kept available". English documents only. */
  archivedReason?: string;
  /** Logo and Back. */
  backHref: string;
  languages?: { locale: LegalLocale; href: string }[];
  /** The announced version, on the text in force. */
  upcoming?: { effectiveAt: Date; href: string; compareHref: string };
  historyHref?: string;
  children: ReactNode;
}) {
  const t = LEGAL_STRINGS[locale];

  return (
    <LegalFrame locale={locale} backHref={backHref} languages={languages} toc>
      <header className="mb-14">
        <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-white/30">
          {t.eyebrow}
        </p>
        <h1 className="font-serif mb-4 text-5xl font-bold tracking-tight text-white">
          {title}
        </h1>
        <p className="text-sm text-white/40">
          {status === "withdrawn" ? null : "effectiveAt" in dates ? (
            <>
              {t.effective}{" "}
              <time dateTime={dates.effectiveAt.toISOString()}>{effectiveMoment(dates.effectiveAt, locale)}</time>
              &ensp;·&ensp;
            </>
          ) : (
            <>
              {t.lastUpdated}{" "}
              <time dateTime={dates.lastUpdated}>{formatDate(dates.lastUpdated, locale)}</time>
              &ensp;·&ensp;{t.effective}{" "}
              <time dateTime={dates.effectiveFrom}>{formatDate(dates.effectiveFrom, locale)}</time>
              &ensp;·&ensp;
            </>
          )}
          {t.version} <code className="text-white/50">{version}</code>
          {historyHref && (
            <>
              &ensp;·&ensp;
              <Link href={historyHref} className="text-white/70 underline underline-offset-2">
                {t.history}
              </Link>
            </>
          )}
        </p>
      </header>

      {translationStatus === "draft" && authoritativeHref && <DraftNotice locale={locale} authoritativeHref={authoritativeHref} />}

      {status === "replaced" && (
        <Notice title={t.superseded.title}>
          {t.superseded.beforeVersion}
          {version}
          {archivedReason ? `, kept available ${archivedReason}. The ` : t.superseded.afterVersion}
          <NoticeLink href={currentHref}>{t.superseded.currentVersion}</NoticeLink>
          {t.superseded.afterLink}
        </Notice>
      )}
      {status === "upcoming" && "effectiveAt" in dates && (
        <Notice title={t.upcoming.title}>
          {t.upcoming.text.replace("{date}", effectiveMoment(dates.effectiveAt, locale))} <NoticeLink href={currentHref}>{t.readInForce}</NoticeLink>
        </Notice>
      )}
      {status === "withdrawn" && (
        <Notice title={t.withdrawn.title}>
          {t.withdrawn.text} <NoticeLink href={currentHref}>{t.readInForce}</NoticeLink>
        </Notice>
      )}
      {upcoming && (
        <Notice title={t.next.title.replace("{date}", effectiveMoment(upcoming.effectiveAt, locale))}>
          <NoticeLink href={upcoming.href}>{t.next.read}</NoticeLink>
          &ensp;·&ensp;
          <NoticeLink href={upcoming.compareHref} rel="nofollow">
            {t.next.compare}
          </NoticeLink>
        </Notice>
      )}

      <div className="space-y-14">{children}</div>
    </LegalFrame>
  );
}

/** On anything that shows an unreviewed translation. */
export function DraftNotice({ locale, authoritativeHref }: { locale: LegalLocale; authoritativeHref: string }) {
  const t = LEGAL_STRINGS[locale].draft;
  return (
    <div className="mb-10 rounded-2xl border border-amber-400/25 bg-amber-400/5 p-5">
      <p className="mb-1 font-medium text-amber-200/90">{t.title}</p>
      <p className="text-sm text-amber-100/60">
        {t.before}
        <Link href={authoritativeHref} hrefLang={LEGAL_LOCALE_TAGS.en} className="underline underline-offset-2">
          {t.authoritative}
        </Link>
        {t.after}
      </p>
    </div>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mb-10 rounded-2xl border border-white/10 bg-white/4 p-5">
      <p className="mb-1 font-medium text-white/85">{title}</p>
      <p className="text-sm text-white/50">{children}</p>
    </div>
  );
}

function NoticeLink({ href, rel, children }: { href: string; rel?: string; children: ReactNode }) {
  return (
    <Link href={href} rel={rel} className="underline underline-offset-2 text-white/70">
      {children}
    </Link>
  );
}
