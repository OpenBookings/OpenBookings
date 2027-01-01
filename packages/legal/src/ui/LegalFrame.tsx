import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import type { LegalLocale } from "../types";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { LegalTOC } from "./LegalTOC";
import { LEGAL_LOCALE_TAGS, LEGAL_STRINGS } from "./strings";

/** The page shell of everything under /legal. */
export function LegalFrame({
  locale,
  backHref,
  languages = [],
  toc = false,
  children,
}: {
  locale: LegalLocale;
  /** Logo and Back. */
  backHref: string;
  /** The switcher shows when there is a choice. */
  languages?: { locale: LegalLocale; href: string }[];
  /** A table of contents beside the text, from its sections. */
  toc?: boolean;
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
          {toc && (
            <aside className="hidden lg:block w-56 shrink-0">
              <div className="sticky top-28">
                <LegalTOC heading={t.onThisPage} navLabel={t.tableOfContents} />
              </div>
            </aside>
          )}

          {/* Main content */}
          <article className="min-w-0 flex-1 max-w-2xl">
            {children}
          </article>
        </div>
      </div>
    </div>
  );
}
