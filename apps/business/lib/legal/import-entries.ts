import { readFileSync } from "node:fs";
import type { ImportEntry } from "@openbookings/legal/import";
import { HOST_AGREEMENT_VERSIONS, type HostAgreementVersion } from "./host-agreement";
import { HOST_PRIVACY_VERSIONS } from "./host-privacy";

const entries = (document: "host-agreement" | "host-privacy", versions: readonly HostAgreementVersion[]): ImportEntry[] =>
  versions.toReversed().map(({ version, effectiveFrom, inShort = [] }) => ({
    document,
    version,
    effectiveFrom,
    texts: [
      {
        locale: "en",
        mdx: readFileSync(new URL(`../../content/legal/${document}/${version}/en.mdx`, import.meta.url), "utf8"),
        inShort,
        status: "translated",
      },
    ],
  }));

/** The published Host Agreement and privacy notice, oldest first. For packages/legal/scripts/import.ts, not for pages. */
export function legalImportEntries(): ImportEntry[] {
  return [...entries("host-agreement", HOST_AGREEMENT_VERSIONS), ...entries("host-privacy", HOST_PRIVACY_VERSIONS)];
}
