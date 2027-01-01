import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { HOST_PRIVACY_PATH, HOST_PRIVACY_TITLE, HOST_PRIVACY_VERSION } from "@openbookings/authz/host-privacy";
import { LegalDocument } from "@openbookings/legal/ui";
import { HOST_PRIVACY_VERSIONS, getHostPrivacyVersion } from "@/lib/legal/host-privacy";

/**
 * The Privacy notice for hosts is public: people must be able to read it
 * before they have an account (an invitee, someone about to sign up). So no
 * session is read, proxy.ts leaves /legal/host-privacy out of its matcher,
 * and the pages are static.
 */
export const hostPrivacyMetadata: Metadata = {
  title: HOST_PRIVACY_TITLE,
  description: "What OpenBookings keeps about the people who use the business console, why, and for how long.",
};

/** Every registered version, for static generation of the archive pages. */
export function hostPrivacyVersionParams(): { version: string }[] {
  return HOST_PRIVACY_VERSIONS.map((v) => ({ version: v.version }));
}

export async function renderHostPrivacy(version: string) {
  const entry = getHostPrivacyVersion(version);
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
      archivedReason="so you can read what it said while it was in force"
      backHref="/"
    >
      <Body />
    </LegalDocument>
  );
}
