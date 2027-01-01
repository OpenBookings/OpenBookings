import type { Queryable } from "@openbookings/db";
import { legalTexts, listVersions } from "../read";
import { LegalBody } from "../render";
import type { LegalDocument as Document, LegalLocale, LegalText, ListedVersion } from "../types";
import { LegalDocument } from "./LegalDocument";
import { LegalFrame } from "./LegalFrame";
import { LEGAL_STRINGS } from "./strings";

/** Where an app shows a document. */
export type LegalSite = {
  /** The address of the text in force: /legal/en/terms, /legal/host-agreement. */
  base: (locale: LegalLocale) => string;
  /** Logo and Back. */
  backHref: string;
  /** See `LegalDocument`. */
  archivedReason?: string;
};

export type LegalPageData = {
  version: ListedVersion;
  /** In the language asked for, or else the one that counts. */
  text: LegalText;
  locales: LegalLocale[];
  upcoming: ListedVersion | null;
};

/**
 * What a legal page shows: an exact version, or without one the version in
 * force. Null for a version that was never published; "empty" when nothing is
 * in force yet. Everything that depends on the clock comes from one query.
 */
export async function loadLegalPage(db: Queryable, document: Document, locale: LegalLocale, version?: string): Promise<LegalPageData | "empty" | null> {
  const versions = await listVersions(db, document);
  const found = versions.find((v) => (version === undefined ? v.status === "in_force" : v.version === version));
  if (!found) return version === undefined ? "empty" : null;
  const texts = await legalTexts(db, document, found.version);
  return {
    version: found,
    text: texts.find((t) => t.locale === locale) ?? texts.find((t) => t.isAuthoritative)!,
    locales: texts.map((t) => t.locale),
    upcoming: versions.find((v) => v.status === "upcoming") ?? null,
  };
}

export function LegalVersionPage({ page, locale, site }: { page: LegalPageData | "empty"; locale: LegalLocale; site: LegalSite }) {
  if (page === "empty") return <LegalEmpty locale={locale} backHref={site.backHref} />;

  const { version, text, locales, upcoming } = page;
  const current = version.status === "in_force";
  const base = site.base(text.locale);
  const href = (code: LegalLocale) => (current ? site.base(code) : `${site.base(code)}/v/${version.version}`);

  return (
    <LegalDocument
      title={text.title}
      version={version.version}
      locale={text.locale}
      dates={{ effectiveAt: version.effectiveAt }}
      status={version.status}
      translationStatus={text.translationStatus}
      currentHref={base}
      authoritativeHref={href("en")}
      archivedReason={site.archivedReason}
      backHref={site.backHref}
      languages={locales.map((code) => ({ locale: code, href: href(code) }))}
      upcoming={
        current && upcoming
          ? { effectiveAt: upcoming.effectiveAt, href: `${base}/v/${upcoming.version}`, compareHref: `${base}/compare/${version.version}...${upcoming.version}` }
          : undefined
      }
      historyHref={`${base}/history`}
    >
      <LegalBody markdown={text.markdown} locale={text.locale} />
    </LegalDocument>
  );
}

/** A new install, before the first text is published. */
export function LegalEmpty({ locale, backHref }: { locale: LegalLocale; backHref: string }) {
  return (
    <LegalFrame locale={locale} backHref={backHref}>
      <p className="text-white/70">{LEGAL_STRINGS[locale].noText}</p>
    </LegalFrame>
  );
}
