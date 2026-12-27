/** The legal documents OpenBookings publishes, by their address on the legal site (apps/legal). */
export const LEGAL_SLUGS = ["terms", "privacy", "host-agreement", "host-privacy"] as const;
export type LegalSlug = (typeof LEGAL_SLUGS)[number];

/** A published version, as the legal site's `/current.json` gives it. */
export type PublishedLegal = {
  version: string;
  /** YYYY-MM-DD, in Amsterdam. */
  effectiveFrom: string;
  url: string;
  /** One self-contained HTML file. */
  copyUrl: string;
  /** Markdown. */
  textUrl: string;
  inShort: string[];
  numbers: Record<string, number>;
};

export type CurrentLegalFile = Partial<Record<LegalSlug, { current: PublishedLegal | null; upcoming: PublishedLegal[] }>>;
