import { BRAND_NAME, OPERATOR_LEGAL_URLS, SELF_HOSTED } from "@openbookings/site-config";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { HOST_PRIVACY_PATH, HOST_PRIVACY_TITLE, HOST_PRIVACY_VERSION } from "@openbookings/authz/host-privacy";
import { LegalDocument } from "@/components/legal/LegalDocument";
import { HOST_PRIVACY_VERSIONS, getHostPrivacyVersion } from "@/lib/legal/host-privacy";

/**
 * The Privacy notice for hosts is public: people must be able to read it
 * before they have an account (an invitee, someone about to sign up). So no
 * session is read, proxy.ts leaves /legal/host-privacy out of its matcher,
 * and the pages are static.
 */
export const hostPrivacyMetadata: Metadata = {
  title: HOST_PRIVACY_TITLE,
  description: `What ${BRAND_NAME} keeps about the people who use the business console, why, and for how long.`,
};

/** Every registered version, for static generation of the archive pages. */
export function hostPrivacyVersionParams(): { version: string }[] {
  return HOST_PRIVACY_VERSIONS.map((v) => ({ version: v.version }));
}

export async function renderHostPrivacy(version: string) {
  if (SELF_HOSTED) {
    const url = OPERATOR_LEGAL_URLS["host-privacy"];
    if (!url) notFound();
    redirect(url);
  }
  const entry = getHostPrivacyVersion(version);
  if (!entry) notFound();

  const { default: Body, title } = await entry.load();
  return (
    <LegalDocument
      version={entry}
      title={title}
      isArchived={entry.version !== HOST_PRIVACY_VERSION}
      currentHref={HOST_PRIVACY_PATH}
      archivedReason="so you can read what it said while it was in force"
      backHref="/"
    >
      <Body />
    </LegalDocument>
  );
}
