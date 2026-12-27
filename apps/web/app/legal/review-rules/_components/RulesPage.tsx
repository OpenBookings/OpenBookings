import { BRAND_LOGO_URL, BRAND_NAME } from "@openbookings/site-config";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { TableOfContents } from "./TableOfContents";

const DATE = new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

/** The page around the rules: top bar, table of contents and heading. */
export function RulesPage({ title, lastUpdated, children }: { title: string; lastUpdated: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[oklch(0.1405_0.0044_285.8238)] text-white">
      <div
        className="fixed inset-0 pointer-events-none"
        style={{
          background:
            "radial-gradient(ellipse 80% 50% at 50% -10%, rgba(255,255,255,0.04) 0%, transparent 70%)",
        }}
      />

      <header className="sticky top-0 z-30 border-b border-white/6 bg-[oklch(0.1405_0.0044_285.8238)]/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-2">
            <Image src={BRAND_LOGO_URL} width={96} height={72} alt={BRAND_NAME} className="h-8 w-auto" draggable="false" />
          </Link>
          <Link
            href="/"
            className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm text-white/60 transition-all hover:bg-white/10 hover:text-white"
          >
            <svg
              aria-hidden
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
            Back
          </Link>
        </div>
      </header>

      <div className="mx-auto flex max-w-6xl gap-16 px-6 py-16">
        <aside className="hidden lg:block w-56 shrink-0">
          <div className="sticky top-28">
            <TableOfContents />
          </div>
        </aside>

        <article className="min-w-0 flex-1 max-w-2xl">
          <header className="mb-14">
            <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-white/30">Legal</p>
            <h1 className="font-serif mb-4 text-5xl font-bold tracking-tight text-white">{title}</h1>
            <p className="text-sm text-white/40">
              Last updated: <time dateTime={lastUpdated}>{DATE.format(new Date(lastUpdated))}</time>
            </p>
          </header>
          <div className="space-y-14">{children}</div>
        </article>
      </div>
    </div>
  );
}

/** `id` is typed by hand: other pages and texts link to it. */
export function Section({
  id,
  number,
  title,
  children,
}: {
  id: string;
  number: string | number;
  title: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-28">
      <div className="mb-5 flex items-baseline gap-3">
        <span className="shrink-0 text-sm font-semibold text-white/40">{number}.</span>
        <h2 className="text-2xl font-semibold tracking-tight text-white">{title}</h2>
      </div>
      {children}
    </section>
  );
}

/** The intro block directly under the title. */
export function Lead({ children }: { children: ReactNode }) {
  return (
    <div className="mb-12 rounded-2xl border border-white/8 bg-white/3 p-6 backdrop-blur-sm [&>p]:mb-3 [&>p]:text-base [&>p]:leading-relaxed [&>p]:text-white/70 [&>p:last-child]:mb-0 [&>ul:last-child]:mb-0">
      {children}
    </div>
  );
}

export function InlineLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      className="text-white underline underline-offset-2 decoration-white/30 hover:decoration-white/70 transition-all"
    >
      {children}
    </a>
  );
}
