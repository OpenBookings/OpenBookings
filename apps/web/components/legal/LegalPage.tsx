import { BRAND_NAME, OPERATOR_LEGAL_URLS, SELF_HOSTED } from "@openbookings/site-config";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import type { MDXComponents } from "mdx/types";
import type { ComponentProps } from "react";
import { LegalDocument } from "@/components/legal/LegalDocument";
import { Meta } from "@/components/legal/elements";
import { LEGAL_STRINGS } from "@/lib/legal/strings";
import {
  getCurrentVersion,
  getDocument,
  getVersion,
  isLegalLocale,
  LEGAL_DOCUMENTS,
  LEGAL_LOCALES,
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

export async function generateLegalMetadata(params: Params): Promise<Metadata> {
  if (SELF_HOSTED) return {};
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
    title: `${title} | ${BRAND_NAME}`,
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
  const { why, legalBasis } = LEGAL_STRINGS[locale];

  return {
    Meta: (props: ComponentProps<typeof Meta>) => (
      <Meta {...props} labels={{ why, legalBasis }} />
    ),
  };
}

/** These texts are OpenBookings B.V.'s. A self-hosted site sends people to its operator's own, or shows none. */
function operatorDocument(slug: string): never {
  const url = slug === "terms" || slug === "privacy" ? OPERATOR_LEGAL_URLS[slug] : undefined;
  if (!url) notFound();
  redirect(url);
}

export async function renderLegalPage(params: Params) {
  if (SELF_HOSTED) operatorDocument(params.doc);
  const resolved = await resolve(params);
  if (!resolved) notFound();

  const { doc, version, locale, status, title, Body, isArchived } = resolved;

  return (
    <LegalDocument
      doc={doc}
      version={version}
      locale={locale}
      status={status}
      title={title}
      isArchived={isArchived}
    >
      <Body components={localisedMdxComponents(locale)} />
    </LegalDocument>
  );
}

/** Every locale of every document's current version. */
export function legalStaticParams(): Array<{ locale: string; doc: string }> {
  return LEGAL_DOCUMENTS.flatMap((doc) =>
    LEGAL_LOCALES.map((locale) => ({ locale, doc: doc.slug }))
  );
}

/** Every locale of every registered version, including superseded ones. */
export function legalVersionStaticParams(): Array<{
  locale: string;
  doc: string;
  version: string;
}> {
  return LEGAL_DOCUMENTS.flatMap((doc) =>
    doc.versions.flatMap((version) =>
      LEGAL_LOCALES.map((locale) => ({
        locale,
        doc: doc.slug,
        version: version.version,
      }))
    )
  );
}
