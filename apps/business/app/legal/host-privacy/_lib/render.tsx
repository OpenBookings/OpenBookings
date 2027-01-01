import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { HOST_PRIVACY_PATH, HOST_PRIVACY_TITLE, HOST_PRIVACY_VERSION } from "@openbookings/authz/host-privacy";
import { getPool } from "@openbookings/db";
import { legalSource } from "@openbookings/legal";
import { LegalDocument, type LegalSite, LegalVersionPage, loadLegalPage } from "@openbookings/legal/ui";
import { getHostPrivacyVersion } from "@/lib/legal/host-privacy";

/**
 * The Privacy notice for hosts is public: people must be able to read it
 * before they have an account (an invitee, someone about to sign up). So no
 * session is read, and proxy.ts leaves /legal/host-privacy out of its matcher.
 */
export const hostPrivacyMetadata: Metadata = {
  title: HOST_PRIVACY_TITLE,
  description: "What OpenBookings keeps about the people who use the business console, why, and for how long.",
};

export const hostPrivacySite: LegalSite = {
  base: () => HOST_PRIVACY_PATH,
  archivedReason: "so you can read what it said while it was in force",
  backHref: "/",
};

/** An exact version, or without one the version in force. */
export async function renderHostPrivacy(version?: string) {
  if (legalSource("host-privacy") === "db") {
    const page = await loadLegalPage(getPool(), "host-privacy", "en", version);
    if (!page) notFound();
    return <LegalVersionPage page={page} locale="en" site={hostPrivacySite} />;
  }

  const entry = getHostPrivacyVersion(version ?? HOST_PRIVACY_VERSION);
  if (!entry) notFound();

  const { default: Body, title } = await entry.load();
  return (
    <LegalDocument
      title={title}
      version={entry.version}
      locale="en"
      dates={entry}
      status={entry.version === HOST_PRIVACY_VERSION ? "in_force" : "replaced"}
      translationStatus="translated"
      currentHref={HOST_PRIVACY_PATH}
      archivedReason={hostPrivacySite.archivedReason}
      backHref={hostPrivacySite.backHref}
    >
      <Body />
    </LegalDocument>
  );
}
