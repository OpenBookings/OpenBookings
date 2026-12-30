import type { ComponentType } from "react";
import type { MDXProps } from "mdx/types";
import { HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import { DEFAULT_COMMISSION_LABEL } from "@openbookings/stripe/commission-rate";

export type HostAgreementVersion = {
  /** Also the archive URL segment: /legal/host-agreement/v/<version>. */
  version: string;
  /** ISO dates (YYYY-MM-DD). */
  effectiveFrom: string;
  lastUpdated: string;
  load: () => Promise<{ default: ComponentType<MDXProps>; title: string }>;
  /**
   * The self-contained HTML copy emailed after accepting this version
   * (generated, see lib/legal/host-agreement-copy.ts). Required for the
   * version hosts accept now.
   */
  loadCopy?: () => Promise<{ default: { html: string } }>;
  /**
   * "In short": four lines beside the text on onboarding's agreement step and
   * the signer's page, cut from the version's own Lead. Numbers come from
   * their constants (lib/legal/host-agreement.test.ts checks them against the
   * Lead). Required for the version hosts accept now.
   */
  inShort?: readonly string[];
};

/**
 * Every published version of the Host Agreement, newest first. English only:
 * the agreement says the English text is the sole authoritative version.
 *
 * A version stays here after it is superseded, so a host can always read the
 * exact text it accepted (the acceptance record links to its version's page).
 * v1.2 (the "Partner Agreement") was never published here and is not listed.
 */
export const HOST_AGREEMENT_VERSIONS: readonly HostAgreementVersion[] = [
  {
    version: "1.12",
    effectiveFrom: "2026-12-31",
    lastUpdated: "2026-12-31",
    load: () => import("@/content/legal/host-agreement/1.12/en.mdx"),
    loadCopy: () => import("@/content/legal/host-agreement/1.12/en.copy.json"),
    inShort: [
      "Guests pay you directly",
      `${DEFAULT_COMMISSION_LABEL} of the room price incl. VAT`,
      "Never on tourist tax",
      "Ranked by price, nothing for sale",
    ],
  },
  {
    version: "1.11",
    effectiveFrom: "2026-12-29",
    lastUpdated: "2026-12-29",
    load: () => import("@/content/legal/host-agreement/1.11/en.mdx"),
    loadCopy: () => import("@/content/legal/host-agreement/1.11/en.copy.json"),
    inShort: [
      "Guests pay you directly",
      `${DEFAULT_COMMISSION_LABEL} of the room price incl. VAT`,
      "Never on tourist tax",
      "Ranked by price, nothing for sale",
    ],
  },
  {
    version: "1.10",
    effectiveFrom: "2026-12-18",
    lastUpdated: "2026-12-18",
    load: () => import("@/content/legal/host-agreement/1.10/en.mdx"),
    loadCopy: () => import("@/content/legal/host-agreement/1.10/en.copy.json"),
    inShort: [
      "Guests pay you directly",
      `${DEFAULT_COMMISSION_LABEL} of the room price incl. VAT`,
      "Never on tourist tax",
      "Ranked by price, nothing for sale",
    ],
  },
  {
    version: "1.9",
    effectiveFrom: "2026-12-14",
    lastUpdated: "2026-12-14",
    load: () => import("@/content/legal/host-agreement/1.9/en.mdx"),
    loadCopy: () => import("@/content/legal/host-agreement/1.9/en.copy.json"),
    inShort: [
      "Guests pay you directly",
      `${DEFAULT_COMMISSION_LABEL} of the room price incl. VAT`,
      "Never on tourist tax",
      "Ranked by price, nothing for sale",
    ],
  },
  {
    version: "1.8",
    effectiveFrom: "2026-12-13",
    lastUpdated: "2026-12-13",
    load: () => import("@/content/legal/host-agreement/1.8/en.mdx"),
    loadCopy: () => import("@/content/legal/host-agreement/1.8/en.copy.json"),
    inShort: [
      "Guests pay you directly",
      `${DEFAULT_COMMISSION_LABEL} of the room price incl. VAT`,
      "Never on tourist tax",
      "Ranked by price, nothing for sale",
    ],
  },
  {
    version: "1.7",
    effectiveFrom: "2026-12-12",
    lastUpdated: "2026-12-12",
    load: () => import("@/content/legal/host-agreement/1.7/en.mdx"),
    loadCopy: () => import("@/content/legal/host-agreement/1.7/en.copy.json"),
    inShort: [
      "Guests pay you directly",
      `${DEFAULT_COMMISSION_LABEL} of the room price incl. VAT`,
      "Never on tourist tax",
      "Ranked by price, nothing for sale",
    ],
  },
  {
    version: "1.6",
    effectiveFrom: "2026-11-27",
    lastUpdated: "2026-11-27",
    load: () => import("@/content/legal/host-agreement/1.6/en.mdx"),
    loadCopy: () => import("@/content/legal/host-agreement/1.6/en.copy.json"),
    inShort: [
      "Guests pay you directly",
      `${DEFAULT_COMMISSION_LABEL} of the room price incl. VAT`,
      "Never on tourist tax",
      "Ranked by price, nothing for sale",
    ],
  },
  {
    version: "1.5",
    effectiveFrom: "2026-11-27",
    lastUpdated: "2026-11-27",
    load: () => import("@/content/legal/host-agreement/1.5/en.mdx"),
  },
  {
    version: "1.4",
    effectiveFrom: "2026-11-20",
    lastUpdated: "2026-11-20",
    load: () => import("@/content/legal/host-agreement/1.4/en.mdx"),
  },
  {
    version: "1.3",
    effectiveFrom: "2026-11-18",
    lastUpdated: "2026-11-18",
    load: () => import("@/content/legal/host-agreement/1.3/en.mdx"),
  },
];

export function getHostAgreementVersion(version: string): HostAgreementVersion | undefined {
  return HOST_AGREEMENT_VERSIONS.find((v) => v.version === version);
}

/** The version hosts accept now. Its text must be registered above. */
export function currentHostAgreement(): HostAgreementVersion {
  const current = getHostAgreementVersion(HOST_AGREEMENT_VERSION);
  if (!current) {
    throw new Error(`Host Agreement ${HOST_AGREEMENT_VERSION} has no registered text`);
  }
  return current;
}
