import type { Queryable } from "@openbookings/db";
import Link from "next/link";
import { compareTexts, parseRange, type Piece, type SectionChange } from "../compare";
import { legalTexts, listVersions, versionBefore } from "../read";
import type { LegalDocument as Document, LegalLocale, LegalText, ListedVersion } from "../types";
import { DraftNotice } from "./LegalDocument";
import { LegalFrame } from "./LegalFrame";
import type { LegalSite } from "./LegalVersionPage";
import { effectiveMoment, LEGAL_LOCALE_TAGS, LEGAL_STRINGS } from "./strings";

export type LegalComparison = {
  from: ListedVersion;
  to: ListedVersion;
  locale: LegalLocale;
  title: string;
  changes: SectionChange[];
  /** Draft when either text is. */
  translationStatus: LegalText["translationStatus"];
  /** What `to` says changed, when `from` is the version it replaced. */
  summary: string | null;
};

/** Two exact versions, in the language asked for when both have it. Null when the range or a version doesn't exist. */
export async function loadLegalComparison(db: Queryable, document: Document, locale: LegalLocale, range: string): Promise<LegalComparison | null> {
  const names = parseRange(range);
  if (!names) return null;
  const versions = await listVersions(db, document);
  const [from, to] = names.map((name) => versions.find((v) => v.version === name));
  if (!from || !to) return null;

  const [before, after] = await Promise.all([legalTexts(db, document, from.version), legalTexts(db, document, to.version)]);
  const shared = [before, after].every((texts) => texts.some((t) => t.locale === locale));
  const pick = (texts: LegalText[]) => texts.find((t) => (shared ? t.locale === locale : t.isAuthoritative))!;
  const [old, text] = [pick(before), pick(after)];
  return {
    from,
    to,
    locale: text.locale,
    title: text.title,
    changes: compareTexts(old.markdown, text.markdown),
    translationStatus: old.translationStatus === "draft" ? "draft" : text.translationStatus,
    summary: versionBefore(versions, to.version)?.version === from.version ? to.summary : null,
  };
}

export function LegalComparePage({ comparison, site }: { comparison: LegalComparison; site: LegalSite }) {
  const { from, to, locale, title, changes, translationStatus, summary } = comparison;
  const t = LEGAL_STRINGS[locale];
  const base = site.base(locale);

  return (
    <LegalFrame locale={locale} backHref={site.backHref} toc>
      <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-white/30">{t.whatChanged}</p>
      <h1 className="font-serif mb-6 text-5xl font-bold tracking-tight text-white">{title}</h1>
      <ul className="mb-10 space-y-1 text-sm text-white/50">
        {[from, to].map((version, i) => (
          <li key={i}>
            <Link href={`${base}/v/${version.version}`} className="text-white/70 underline underline-offset-2">
              {t.version} {version.version}
            </Link>
            &ensp;·&ensp;
            <time dateTime={version.effectiveAt.toISOString()}>{effectiveMoment(version.effectiveAt, locale)}</time>
            {version.status !== "replaced" && <>&ensp;·&ensp;{t.status[version.status]}</>}
          </li>
        ))}
      </ul>
      {translationStatus === "draft" && <DraftNotice locale={locale} authoritativeHref={`${site.base("en")}/compare/${from.version}...${to.version}`} />}
      {summary && (
        <p lang={LEGAL_LOCALE_TAGS.en} className="mb-10 rounded-2xl border border-white/10 bg-white/4 p-5 text-white/70">
          {summary}
        </p>
      )}
      <LegalChanges changes={changes} locale={locale} />
    </LegalFrame>
  );
}

/** The differences, or that there are none. */
export function LegalChanges({ changes, locale }: { changes: SectionChange[]; locale: LegalLocale }) {
  if (!changes.some((c) => c.change !== "same" || c.renumberedFrom !== null)) return <p className="text-white/70">{LEGAL_STRINGS[locale].noDifferences}</p>;
  return (
    <div className="space-y-6">
      {changes.map((change) => (
        <Change key={change.id} change={change} locale={locale} />
      ))}
    </div>
  );
}

function Change({ change, locale }: { change: SectionChange; locale: LegalLocale }) {
  const t = LEGAL_STRINGS[locale];
  const number = change.number && `${change.number}. `;
  const title = change.title || t.introduction;
  const label = change.change === "added" ? t.added : change.change === "removed" ? t.removed : null;
  const renumbered = change.renumberedFrom !== null && (
    <span className="text-sm text-white/50">
      {t.renumbered} ({change.renumberedFrom} → {change.number ?? "–"})
    </span>
  );

  if (change.change === "same") {
    return (
      <details className="rounded-xl border border-white/8 px-5 py-3 text-white/50">
        <summary className="cursor-pointer">
          {number}
          {title}
          {renumbered && <>&ensp;{renumbered}</>}
        </summary>
        <Pieces pieces={change.pieces} locale={locale} />
      </details>
    );
  }
  return (
    <section id={change.id} data-toc={`${number ?? ""}${title}`} className="scroll-mt-28 rounded-xl border border-white/15 bg-white/3 px-5 py-4">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-xl font-semibold tracking-tight text-white">
          {number}
          {change.titleFrom !== null && <Mark kind="removed" text={change.titleFrom} locale={locale} />}
          {change.titleFrom !== null && " "}
          {change.titleFrom !== null ? <Mark kind="added" text={title} locale={locale} /> : title}
        </h2>
        {label && <span className="text-sm text-white/50">{label}</span>}
        {renumbered}
      </div>
      <Pieces pieces={change.pieces} locale={locale} />
    </section>
  );
}

function Pieces({ pieces, locale }: { pieces: Piece[]; locale: LegalLocale }) {
  return (
    <p className="mt-3 whitespace-pre-line leading-relaxed text-white/70">
      {pieces.map(({ kind, text }, i) => (kind === "same" ? text : <Mark key={i} kind={kind} text={text} locale={locale} />))}
    </p>
  );
}

/** Underlined or struck through, and named for a screen reader: never by colour alone. */
function Mark({ kind, text, locale }: { kind: "added" | "removed"; text: string; locale: LegalLocale }) {
  const t = LEGAL_STRINGS[locale];
  return kind === "added" ? (
    <ins className="rounded-sm bg-emerald-400/15 text-white underline decoration-2 underline-offset-2">
      <span className="sr-only">[{t.added}] </span>
      {text}
    </ins>
  ) : (
    <del className="rounded-sm bg-red-400/15 text-white/60 line-through">
      <span className="sr-only">[{t.removed}] </span>
      {text}
    </del>
  );
}
