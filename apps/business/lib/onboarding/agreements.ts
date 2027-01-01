import { HOST_AGREEMENT_DOC_ID, HOST_AGREEMENT_VERSION, hostAgreementUrl } from "@openbookings/authz/host-agreement";
import type { Queryable } from "@openbookings/db";
import { legalSource, listVersions, type ListedVersion, NoLegalVersionError } from "@openbookings/legal";
import type { Agreements } from "@/app/(onboarding)/onboarding/_lib/host-agreement";

const versionOf = ({ version, contentHash }: Pick<ListedVersion, "version" | "contentHash">) => ({
  docId: `host-agreement@${version}`,
  version,
  documentUrl: hostAgreementUrl(process.env, version),
  contentHash,
});

/**
 * What a new host accepts: the Host Agreement in force, and the next one when
 * it is announced. They won't get its email, so they see it here. An editorial
 * change says nothing new, so nobody is asked.
 */
export async function agreementsToAccept(db: Queryable): Promise<Agreements> {
  if (legalSource("host-agreement") === "repo") {
    return { current: { docId: HOST_AGREEMENT_DOC_ID, version: HOST_AGREEMENT_VERSION, documentUrl: hostAgreementUrl(), contentHash: null }, upcoming: null };
  }
  const versions = await listVersions(db, "host-agreement");
  const current = versions.find((v) => v.status === "in_force");
  if (!current) throw new NoLegalVersionError("host-agreement", null);
  const next = versions.find((v) => v.status === "upcoming" && v.changeType !== "editorial");
  return { current: versionOf(current), upcoming: next ? { ...versionOf(next), effectiveAt: next.effectiveAt, summary: next.summary ?? "" } : null };
}
