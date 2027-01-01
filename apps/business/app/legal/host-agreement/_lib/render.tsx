import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { HOST_AGREEMENT_PATH, HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import { getPool } from "@openbookings/db";
import { legalSource } from "@openbookings/legal";
import { LegalDocument, type LegalSite, LegalVersionPage, loadLegalPage } from "@openbookings/legal/ui";
import { getHostAgreementVersion } from "@/lib/legal/host-agreement";

/** Public, so a hotel can read it before it has an account. Kept out of search engines, like all of this app. */
export const hostAgreementMetadata: Metadata = {
  title: "Host Agreement",
  robots: { index: false, follow: false },
};

export const hostAgreementSite: LegalSite = { base: () => HOST_AGREEMENT_PATH, backHref: "/" };

/** An exact version, or without one the version in force. */
export async function renderHostAgreement(version?: string) {
  if (legalSource("host-agreement") === "db") {
    const page = await loadLegalPage(getPool(), "host-agreement", "en", version);
    if (!page) notFound();
    return <LegalVersionPage page={page} locale="en" site={hostAgreementSite} />;
  }

  const entry = getHostAgreementVersion(version ?? HOST_AGREEMENT_VERSION);
  if (!entry) notFound();

  const { default: Body, title } = await entry.load();
  return (
    <LegalDocument
      title={title}
      version={entry.version}
      locale="en"
      dates={entry}
      status={entry.version === HOST_AGREEMENT_VERSION ? "in_force" : "replaced"}
      translationStatus="translated"
      currentHref={HOST_AGREEMENT_PATH}
      backHref={hostAgreementSite.backHref}
    >
      <Body />
    </LegalDocument>
  );
}
