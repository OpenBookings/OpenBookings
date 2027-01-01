import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { HOST_AGREEMENT_PATH, HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import { getPool } from "@openbookings/db";
import { legalSource } from "@openbookings/legal";
import { LegalDocument, type LegalSite, LegalVersionPage, loadLegalPage } from "@openbookings/legal/ui";
import { getServerSession } from "@/lib/auth";
import { getHostAgreementVersion } from "@/lib/legal/host-agreement";

/**
 * The Host Agreement is for hosts only: every render needs a business-portal
 * session. proxy.ts already sends anyone without one to /login before the page
 * runs; this repeats the check in the page itself, so a change to the proxy's
 * matcher can never publish the agreement to anonymous visitors.
 */
export async function requireBusinessSession(returnTo: string): Promise<void> {
  const session = await getServerSession();
  if (!session) redirect(`/login?redirect=${encodeURIComponent(returnTo)}`);
}

/** Never indexed or cached by anything but the host's own browser. */
export const hostAgreementMetadata: Metadata = {
  title: "Host Agreement",
  robots: { index: false, follow: false, nocache: true },
};

export const hostAgreementSite: LegalSite = { base: () => HOST_AGREEMENT_PATH, backHref: "/dashboard" };

/** An exact version, or without one the version in force. */
export async function renderHostAgreement(version: string | undefined, returnTo: string) {
  await requireBusinessSession(returnTo);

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
      backHref="/dashboard"
    >
      <Body />
    </LegalDocument>
  );
}
