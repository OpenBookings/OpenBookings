import type { PolicyVersion } from "@openbookings/pricing";
import type { LEGAL_FACTS } from "./facts";

export const LEGAL_DOCUMENTS = ["host-agreement", "host-privacy", "terms", "privacy"] as const;
export type LegalDocument = (typeof LEGAL_DOCUMENTS)[number];
/** What we call them in the admin console and in emails. */
export const LEGAL_DOCUMENT_LABELS: Record<LegalDocument, string> = {
  "host-agreement": "Host Agreement",
  "host-privacy": "Privacy notice for hosts",
  terms: "Terms",
  privacy: "Privacy Policy",
};
export type LegalLocale = "en" | "nl" | "fr";
export type ChangeType = "material" | "editorial" | "urgent";

/** What a text states that matters to the product. An old text may lack some. */
export type LegalFacts = { cancellationPolicy?: PolicyVersion } & { [K in Exclude<keyof typeof LEGAL_FACTS, "cancellationPolicy">]?: number };

export type LegalVersion = {
  document: LegalDocument;
  /** "1.12", as bookings and acceptances store it. */
  version: string;
  effectiveAt: Date;
  contentHash: string;
  facts: LegalFacts;
};

export type VersionStatus = "upcoming" | "in_force" | "replaced" | "withdrawn";

export type ListedVersion = LegalVersion & {
  status: VersionStatus;
  /** Null for the imported versions, which never had one. */
  summary: string | null;
  changeType: ChangeType | null;
};

export type LegalText = {
  locale: LegalLocale;
  title: string;
  markdown: string;
  inShort: string[];
  isAuthoritative: boolean;
  translationStatus: "translated" | "draft";
};

/** There is no such published version. Never a reason to use another one. */
export class NoLegalVersionError extends Error {
  constructor(
    readonly document: LegalDocument,
    /** Null when no version was in force. */
    readonly version: string | null,
  ) {
    super(version ? `No published ${document} ${version}` : `No ${document} in force`);
    this.name = "NoLegalVersionError";
  }
}
