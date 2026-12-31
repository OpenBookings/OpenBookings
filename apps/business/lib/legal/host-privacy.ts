import { HOST_PRIVACY_VERSION } from "@openbookings/authz/host-privacy";
import type { HostAgreementVersion } from "./host-agreement";

/** Same shape as a Host Agreement version; the version id is the date. */
export type HostPrivacyVersion = HostAgreementVersion;

/**
 * Every published version of the Privacy notice for hosts, newest first.
 * English only, like the Host Agreement.
 *
 * Never edit a published version's text: add a new dated folder under
 * content/legal/host-privacy, register it here, and bump HOST_PRIVACY_VERSION
 * (packages/authz/src/host-privacy.ts). Old versions stay readable at
 * /legal/host-privacy/v/<version>.
 */
export const HOST_PRIVACY_VERSIONS: readonly HostPrivacyVersion[] = [
  {
    version: "2026-12-31",
    effectiveFrom: "2026-12-31",
    lastUpdated: "2026-12-31",
    load: () => import("@/content/legal/host-privacy/2026-12-31/en.mdx"),
  },
  {
    version: "2026-12-29",
    effectiveFrom: "2026-12-29",
    lastUpdated: "2026-12-29",
    load: () => import("@/content/legal/host-privacy/2026-12-29/en.mdx"),
  },
  {
    version: "2026-12-28",
    effectiveFrom: "2026-12-28",
    lastUpdated: "2026-12-28",
    load: () => import("@/content/legal/host-privacy/2026-12-28/en.mdx"),
  },
  {
    version: "2026-12-27",
    effectiveFrom: "2026-12-27",
    lastUpdated: "2026-12-27",
    load: () => import("@/content/legal/host-privacy/2026-12-27/en.mdx"),
  },
  {
    version: "2026-12-23",
    effectiveFrom: "2026-12-23",
    lastUpdated: "2026-12-23",
    load: () => import("@/content/legal/host-privacy/2026-12-23/en.mdx"),
  },
  {
    version: "2026-12-21",
    effectiveFrom: "2026-12-21",
    lastUpdated: "2026-12-21",
    load: () => import("@/content/legal/host-privacy/2026-12-21/en.mdx"),
  },
  {
    version: "2026-12-20",
    effectiveFrom: "2026-12-20",
    lastUpdated: "2026-12-20",
    load: () => import("@/content/legal/host-privacy/2026-12-20/en.mdx"),
  },
  {
    version: "2026-12-18",
    effectiveFrom: "2026-12-18",
    lastUpdated: "2026-12-18",
    load: () => import("@/content/legal/host-privacy/2026-12-18/en.mdx"),
  },
  {
    version: "2026-12-16",
    effectiveFrom: "2026-12-16",
    lastUpdated: "2026-12-16",
    load: () => import("@/content/legal/host-privacy/2026-12-16/en.mdx"),
  },
  {
    version: "2026-12-14",
    effectiveFrom: "2026-12-14",
    lastUpdated: "2026-12-14",
    load: () => import("@/content/legal/host-privacy/2026-12-14/en.mdx"),
  },
  {
    version: "2026-12-13",
    effectiveFrom: "2026-12-13",
    lastUpdated: "2026-12-13",
    load: () => import("@/content/legal/host-privacy/2026-12-13/en.mdx"),
  },
  {
    version: "2026-12-12",
    effectiveFrom: "2026-12-12",
    lastUpdated: "2026-12-12",
    load: () => import("@/content/legal/host-privacy/2026-12-12/en.mdx"),
  },
];

export function getHostPrivacyVersion(version: string): HostPrivacyVersion | undefined {
  return HOST_PRIVACY_VERSIONS.find((v) => v.version === version);
}

/** The version in force now. Its text must be registered above. */
export function currentHostPrivacyNotice(): HostPrivacyVersion {
  const current = getHostPrivacyVersion(HOST_PRIVACY_VERSION);
  if (!current) throw new Error(`Privacy notice for hosts ${HOST_PRIVACY_VERSION} has no registered text`);
  return current;
}
