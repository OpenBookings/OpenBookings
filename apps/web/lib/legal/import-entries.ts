import { readFileSync } from "node:fs";
import type { LegalDocument } from "@openbookings/legal";
import type { ImportEntry } from "@openbookings/legal/import";
import { LEGAL_DOCUMENTS, LEGAL_LOCALES } from "./documents";

/** The published Terms and Privacy Policy, oldest first. For packages/legal/scripts/import.ts, not for pages. */
export function legalImportEntries(): ImportEntry[] {
  return LEGAL_DOCUMENTS.flatMap(({ slug, versions }) =>
    versions.toReversed().map(({ version, effectiveFrom, locales }) => ({
      document: slug as LegalDocument,
      version,
      effectiveFrom,
      texts: LEGAL_LOCALES.flatMap((locale) => {
        const entry = locales[locale];
        if (!entry) return [];
        const mdx = readFileSync(new URL(`../../content/legal/${slug}/${version}/${locale}.mdx`, import.meta.url), "utf8");
        return [{ locale, mdx, inShort: [], status: entry.status }];
      }),
    })),
  );
}
