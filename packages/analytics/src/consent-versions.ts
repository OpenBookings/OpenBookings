/**
 * The cookie-consent version of each site, kept in code so a change to what
 * Accept covers is a reviewed diff. No imports and no 'use client': a server
 * layout, a route and the browser can all read it.
 */
export type ConsentSite = "guest" | "host";

/** Accept on the guest site also covers the last searches kept on the device: this long. */
export const RECENT_SEARCH_DAYS = 90;

export const CONSENT_SITES: Record<
  ConsentSite,
  {
    /** Raise this when what Accept covers changes: visitors are asked again. */
    version: number;
    /** First version whose Accept covers tracking opens and clicks in emails. */
    emailTrackingFrom: number;
    /** What the banner says Accept covers. Pinned to `version` in the tests. */
    acceptCovers: string;
    /** The banner's buttons. The site's privacy text names them too; its tests check that. */
    buttons: { accept: string; decline: string };
  }
> = {
  guest: {
    version: 3,
    emailTrackingFrom: 2,
    acceptCovers:
      "We'd like to use some cookies and analytics to see where travellers get lost, that way we can draw better maps.",
    buttons: { accept: "Come along", decline: "No thanks" },
  },
  host: {
    version: 2,
    emailTrackingFrom: 2,
    acceptCovers:
      "May we use analytics cookies (including session recordings) to see how you find your way around the console? That way we know what to tidy up behind the front desk. Saying no is totally fine.",
    buttons: { accept: "Count me in", decline: "No thanks" },
  },
};

/** `"2"` and `"2.0"` are 2; anything that is not a whole number is unknown. */
export function parseConsentVersion(raw: string): number | null {
  const m = /^(\d+)(?:\.0+)?$/.exec(raw.trim());
  return m ? Number(m[1]) : null;
}

/**
 * What a consent event records as the wording the visitor was shown: the
 * banner version plus, where the app has one, the policy document it links
 * to, e.g. `2+privacy@2026-12-12/en`.
 */
export function consentBannerVersion(site: ConsentSite, documentId?: string): string {
  const version = String(CONSENT_SITES[site].version);
  return documentId ? `${version}+${documentId}` : version;
}

export function readBannerVersion(bannerVersion: string): { version: number | null; site: ConsentSite | null } {
  const [head = "", documentId = ""] = bannerVersion.split("+", 2);
  const site: ConsentSite | null = documentId.startsWith("host-privacy@")
    ? "host"
    : documentId.startsWith("privacy@")
      ? "guest"
      : null;
  return { version: parseConsentVersion(head), site };
}

/** Did Accept, as shown with this banner version, cover tracking in emails? */
export function emailTrackingAllowed(bannerVersion: string): boolean {
  const { version, site } = readBannerVersion(bannerVersion);
  if (site === null || version === null) return false;
  return version >= CONSENT_SITES[site].emailTrackingFrom;
}
