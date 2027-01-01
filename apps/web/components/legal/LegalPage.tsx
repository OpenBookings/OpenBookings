import { notFound } from "next/navigation";
import type { Metadata } from "next";
import type { MDXComponents } from "mdx/types";
import { cache, type ComponentProps } from "react";
import { getPool } from "@openbookings/db";
import { legalSource, type LegalDocument as DocumentName } from "@openbookings/legal";
import { LegalDocument, type LegalSite, LegalVersionPage, loadLegalPage, Meta } from "@openbookings/legal/ui";
import {
  getCurrentVersion,
  getDocument,
  getVersion,
  isLegalLocale,
  resolveLocaleEntry,
  type LegalLocale,
} from "@/lib/legal/documents";

type Params = { locale: string; doc: string; version?: string };

/**
 * Resolves a request to a concrete (document, version, locale) triple, or
 * `undefined` when any part is unknown. Kept separate from rendering so both
 * the page and its metadata resolve identically.
 */
async function resolve({ locale, doc: slug, version }: Params) {
  if (!isLegalLocale(locale)) return undefined;

  const doc = getDocument(slug);
  if (!doc) return undefined;

  const resolvedVersion = version ? getVersion(doc, version) : getCurrentVersion(doc);
  if (!resolvedVersion) return undefined;

  const resolved = resolveLocaleEntry(resolvedVersion, locale, doc.fallbackLocale);
  if (!resolved) return undefined;

  const loaded = await resolved.entry.load();

  return {
    doc,
    version: resolvedVersion,
    locale: resolved.renderedLocale,
    requestedLocale: locale as LegalLocale,
    status: resolved.entry.status,
    title: loaded.title,
    Body: loaded.default,
    isArchived: resolvedVersion.version !== doc.currentVersion,
  };
}

/** Where the guest site shows a document. */
export const legalSite = (document: DocumentName): LegalSite => ({ base: (locale) => `/legal/${locale}/${document}`, backHref: "/" });

/** The document an address names, when its pages read from the database. */
export function databaseDocument({ locale, doc }: { locale: string; doc: string }): { document: DocumentName; locale: LegalLocale } | null {
  if (!isLegalLocale(locale) || !getDocument(doc)) return null;
  const document = doc as DocumentName;
  return legalSource(document) === "db" ? { document, locale } : null;
}

// Once per request, so the metadata and the page can't disagree at midnight.
const loadPage = cache((document: DocumentName, locale: LegalLocale, version?: string) => loadLegalPage(getPool(), document, locale, version));

async function databaseMetadata({ document, locale }: { document: DocumentName; locale: LegalLocale }, version?: string): Promise<Metadata> {
  const page = await loadPage(document, locale, version);
  if (!page || page === "empty") return { robots: { index: false, follow: true } };

  // The same rules as for the repo below: only a reviewed text in force is indexed.
  const { text, locales } = page;
  const shouldIndex = page.version.status === "in_force" && text.translationStatus === "translated";
  const href = (code: LegalLocale) => `/legal/${code}/${document}`;
  return {
    title: `${text.title} | OpenBookings`,
    alternates: {
      canonical: href(shouldIndex && text.locale === locale ? locale : "en"),
      languages: Object.fromEntries(locales.map((code) => [code, href(code)])),
    },
    robots: shouldIndex ? undefined : { index: false, follow: true },
    other: { "ob:document-version": `${document}@${page.version.version}/${text.locale}` },
  };
}

export async function generateLegalMetadata(params: Params): Promise<Metadata> {
  const target = databaseDocument(params);
  if (target) return databaseMetadata(target, params.version);

  const resolved = await resolve(params);
  if (!resolved) return {};

  const { doc, title, status, isArchived, locale, requestedLocale } = resolved;

  // A superseded version and an unreviewed translation must not compete with
  // the authoritative text in search results.
  const shouldIndex = !isArchived && status === "translated";

  // A reviewed translation is its own page: pointing its canonical at the
  // fallback language while listing it under `languages` tells search engines
  // to drop it. Everything else (a draft, an archived version, or a language
  // this document lacks, which renders the fallback text) points at the
  // fallback language's current page.
  const ownPage = shouldIndex && locale === requestedLocale;
  const canonicalLocale = ownPage ? locale : doc.fallbackLocale;

  return {
    title: `${title} | OpenBookings`,
    alternates: {
      canonical: `/legal/${canonicalLocale}/${doc.slug}`,
      languages: Object.fromEntries(
        (Object.keys(resolved.version.locales) as LegalLocale[]).map((code) => [
          code,
          `/legal/${code}/${doc.slug}`,
        ])
      ),
    },
    robots: shouldIndex ? undefined : { index: false, follow: true },
    other: {
      // Lets a consent record name exactly what was rendered.
      "ob:document-version": `${doc.slug}@${resolved.version.version}/${locale}`,
    },
  };
}

/**
 * Per-render overrides layered on top of the global mapping in
 * `mdx-components.tsx`.
 *
 * `Meta` renders two labels of its own ("Why", "Legal basis") that the
 * document does not supply, so it is the one component whose output depends on
 * the locale being rendered. MDX merges a component's `components` prop over
 * the global mapping, which gives a per-request substitution without a client
 * boundary or a request-scoped store.
 */
function localisedMdxComponents(locale: LegalLocale): MDXComponents {
  return {
    Meta: (props: ComponentProps<typeof Meta>) => <Meta {...props} locale={locale} />,
  };
}

export async function renderLegalPage(params: Params) {
  const target = databaseDocument(params);
  if (target) {
    const page = await loadPage(target.document, target.locale, params.version);
    if (!page) notFound();
    return <LegalVersionPage page={page} locale={target.locale} site={legalSite(target.document)} />;
  }

  const resolved = await resolve(params);
  if (!resolved) notFound();

  const { doc, version, locale, status, title, Body, isArchived } = resolved;
  const href = (code: LegalLocale) => `/legal/${code}/${doc.slug}${isArchived ? `/v/${version.version}` : ""}`;

  return (
    <LegalDocument
      title={title}
      version={version.version}
      locale={locale}
      dates={version}
      status={isArchived ? "replaced" : "in_force"}
      translationStatus={status}
      currentHref={`/legal/${locale}/${doc.slug}`}
      authoritativeHref={href(doc.fallbackLocale)}
      backHref="/"
      languages={(Object.keys(version.locales) as LegalLocale[]).map((code) => ({ locale: code, href: href(code) }))}
    >
      <Body components={localisedMdxComponents(locale)} />
    </LegalDocument>
  );
}
