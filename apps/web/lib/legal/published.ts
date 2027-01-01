import type { Queryable } from "@openbookings/db";
import { HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import { POLICY_VERSION } from "@openbookings/pricing";
import { agreementPolicy, byVersion, inForceOf, legalSource, legalTexts, listVersions, NoLegalVersionError, type LegalLocale } from "@openbookings/legal";
import { getCurrentVersion, getDocument, getVersion, LEGAL_DOCUMENTS, LEGAL_LOCALES } from "./documents";

/** What the site takes from the legal texts besides their pages: from the database or the repo, per document (LEGAL_SOURCE). */

/** The rules and texts a booking made now is made under, read together. Throws when one of them has no version in force: no booking without terms. */
export async function bookingVersions(db: Queryable): Promise<{ policyVersion: string; termsVersion: string; hostAgreementVersion: string }> {
  const published = await inForceOf(db, (["terms", "host-agreement"] as const).filter((document) => legalSource(document) === "db"));
  const agreement = published.get("host-agreement");
  return {
    policyVersion: agreement ? agreementPolicy(agreement) : POLICY_VERSION,
    termsVersion: published.get("terms")?.version ?? getDocument("terms")!.currentVersion,
    hostAgreementVersion: agreement?.version ?? HOST_AGREEMENT_VERSION,
  };
}

/** Today's Terms for a hold that kept no version, or one that isn't published. */
export async function termsHref(db: Queryable, version: string | undefined): Promise<string> {
  const current = "/legal/en/terms";
  if (!version) return current;
  const exact = `${current}/v/${version}`;
  if (legalSource("terms") === "repo") return getVersion(getDocument("terms")!, version) ? exact : current;
  try {
    await byVersion(db, "terms", version);
    return exact;
  } catch (error) {
    if (error instanceof NoLegalVersionError) return current;
    throw error;
  }
}

/** The guest texts and the languages a search engine may show: a draft translation stays out. */
export async function indexedLegalPages(db: Queryable): Promise<{ slug: string; locales: LegalLocale[]; lastModified: string | Date }[]> {
  const pages = await Promise.all(
    LEGAL_DOCUMENTS.map(async (doc) => {
      if (legalSource(doc.slug) === "repo") {
        const { locales, lastUpdated } = getCurrentVersion(doc);
        return [{ slug: doc.slug, locales: LEGAL_LOCALES.filter((locale) => locales[locale]?.status === "translated"), lastModified: lastUpdated }];
      }
      const current = (await listVersions(db, doc.slug)).find((v) => v.status === "in_force");
      if (!current) return [];
      const texts = await legalTexts(db, doc.slug, current.version);
      const reviewed = LEGAL_LOCALES.filter((locale) => texts.some((t) => t.locale === locale && t.translationStatus === "translated"));
      return [{ slug: doc.slug, locales: reviewed, lastModified: current.effectiveAt }];
    }),
  );
  return pages.flat();
}
