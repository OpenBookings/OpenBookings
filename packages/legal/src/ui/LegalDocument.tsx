import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import type { LegalLocale, LegalText, VersionStatus } from "../types";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { LegalTOC } from "./LegalTOC";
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
    // `lang` is set on the document rather than in the root layout, which is
    // shared with the English-only rest of the site. Without it a screen
    // reader announces Dutch prose with English pronunciation.
    <div
      lang={LEGAL_LOCALE_TAGS[locale]}
      className="min-h-screen bg-[oklch(0.1405_0.0044_285.8238)] text-white"
    >
      {/* Subtle gradient overlay */}
      <div
        className="fixed inset-0 pointer-events-none"
        style={{
          background:
            "radial-gradient(ellipse 80% 50% at 50% -10%, rgba(255,255,255,0.04) 0%, transparent 70%)",
        }}
      />

      {/* Top nav */}
      <header className="sticky top-0 z-30 border-b border-white/6 bg-[oklch(0.1405_0.0044_285.8238)]/80 backdrop-blur-xl">
        {/* Three columns from `sm` up, so the switcher is optically centred
            whatever the logo and the back link happen to measure. Below that
            the row wraps and the switcher takes a line of its own rather than
            being squeezed between two fixed-width neighbours. */}
        <div className={`mx-auto flex max-w-6xl items-center justify-between px-6 py-4 ${
            languages.length > 1 ? "flex-wrap gap-y-3 sm:grid sm:grid-cols-[1fr_auto_1fr]" : ""
          }`}
        >
          <Link href={backHref} className="flex items-center gap-2 sm:justify-self-start">
            <Image
              src="https://cdn.openbookings.co/Public/Openbookings-logo-v2.png"
              width={96}
              height={72}
              alt="OpenBookings"
              className="h-8 w-auto"
              draggable="false"
            />
          </Link>
          {languages.length > 1 && (
            <LanguageSwitcher
              languages={languages}
              current={locale}
              label={t.language}
              className="order-last flex w-full justify-center sm:order-none sm:w-auto sm:justify-self-center"
            />
          )}

          <Link
            href={backHref}
            className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/60 transition-all hover:bg-white/10 hover:text-white sm:justify-self-end"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m15 18-6-6 6-6" />
            </svg>
            {t.back}
          </Link>
        </div>
      </header>

      {/* Page body */}
      <div className="mx-auto max-w-6xl px-6 py-16">
        <div className="flex gap-16">
          {/* Sticky sidebar */}
          <aside className="hidden lg:block w-56 shrink-0">
            <div className="sticky top-28">
              <LegalTOC heading={t.onThisPage} navLabel={t.tableOfContents} />
            </div>
          </aside>

          {/* Main content */}
          <article className="min-w-0 flex-1 max-w-2xl">
            <header className="mb-14">
              <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-white/30">
                {t.eyebrow}
              </p>
              <h1 className="font-serif mb-4 text-5xl font-bold tracking-tight text-white">
                {title}
              </h1>
              <p className="text-sm text-white/40">
                {"effectiveAt" in dates ? (
                  <>
                    {t.effective}{" "}
                    <time dateTime={dates.effectiveAt.toISOString()}>{effectiveMoment(dates.effectiveAt, locale)}</time>
                  </>
                ) : (
                  <>
                    {t.lastUpdated}{" "}
                    <time dateTime={dates.lastUpdated}>{formatDate(dates.lastUpdated, locale)}</time>
                    &ensp;·&ensp;{t.effective}{" "}
                    <time dateTime={dates.effectiveFrom}>{formatDate(dates.effectiveFrom, locale)}</time>
                  </>
                )}
                &ensp;·&ensp;{t.version} <code className="text-white/50">{version}</code>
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

            {translationStatus === "draft" && authoritativeHref && (
              <div className="mb-10 rounded-2xl border border-amber-400/25 bg-amber-400/5 p-5">
                <p className="mb-1 font-medium text-amber-200/90">{t.draft.title}</p>
                <p className="text-sm text-amber-100/60">
                  {t.draft.before}
                  <Link
                    href={authoritativeHref}
                    hrefLang={LEGAL_LOCALE_TAGS.en}
                    className="underline underline-offset-2"
                  >
                    {t.draft.authoritative}
                  </Link>
                  {t.draft.after}
                </p>
              </div>
            )}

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
              <Notice title={t.upcoming.title}>{t.upcoming.text.replace("{date}", effectiveMoment(dates.effectiveAt, locale))}</Notice>
            )}
            {status === "withdrawn" && <Notice title={t.withdrawn.title}>{t.withdrawn.text}</Notice>}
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
          </article>
        </div>
      </div>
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
