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

type Env = Readonly<Record<string, string | undefined>>;

/** Spelled out because Next only writes a public setting into the build where it sees its full name. */
const settings = (): Env => ({
  NEXT_PUBLIC_LEGAL_SITE_URL: process.env.NEXT_PUBLIC_LEGAL_SITE_URL,
  NEXT_PUBLIC_TERMS_URL: process.env.NEXT_PUBLIC_TERMS_URL,
  NEXT_PUBLIC_PRIVACY_URL: process.env.NEXT_PUBLIC_PRIVACY_URL,
  NEXT_PUBLIC_HOST_PRIVACY_URL: process.env.NEXT_PUBLIC_HOST_PRIVACY_URL,
  NEXT_PUBLIC_HOST_AGREEMENT_VERSION: process.env.NEXT_PUBLIC_HOST_AGREEMENT_VERSION,
  HOST_AGREEMENT_URL: process.env.HOST_AGREEMENT_URL,
});

/** The address an operator set for their own document. OpenBookings B.V.'s texts are not theirs to use. */
function operatorSetting(slug: LegalSlug, env: Env): string | undefined {
  const own = {
    terms: env.NEXT_PUBLIC_TERMS_URL,
    privacy: env.NEXT_PUBLIC_PRIVACY_URL,
    "host-agreement": env.HOST_AGREEMENT_URL,
    "host-privacy": env.NEXT_PUBLIC_HOST_PRIVACY_URL?.trim() || env.NEXT_PUBLIC_PRIVACY_URL,
  };
  return own[slug]?.trim() || undefined;
}

/** Only http(s), so a typo can't turn a link into a script. */
function webAddress(value: unknown): string | null {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  return /^https?:$/.test(new URL(value).protocol) ? value : null;
}

const legalSite = (env: Env) => webAddress(env.NEXT_PUBLIC_LEGAL_SITE_URL?.trim())?.replace(/\/+$/, "") ?? null;

/**
 * Where a document is read, or one version of it; asks nothing. An operator's
 * document has one address, whatever the version. Null when nothing is set, or
 * an operator's address is malformed.
 */
export function legalUrl(slug: LegalSlug, { env = settings(), version }: { env?: Env; version?: string } = {}): string | null {
  const own = operatorSetting(slug, env);
  if (own) return webAddress(own);
  const site = legalSite(env);
  return site && `${site}/${slug}${version ? `/v/${encodeURIComponent(version)}` : ""}`;
}

/** A heading's address on the legal site: its title, without the number, which moves when a section is added. */
export function headingId(heading: string): string {
  return heading
    .replace(/^\d+\.(?:\d+\.)*\d*\s+/, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

/** A legal text that counts now. `docId` is what an acceptance or a cookie choice stores. */
export type InForce = {
  docId: string;
  version: string;
  url: string;
  /** Null for an operator's own document: we only have its address. */
  copyUrl: string | null;
  textUrl: string | null;
  inShort: string[];
};

/**
 * The version in force. Null when there is none, or when the legal site can't
 * be reached: never throws, so a page that only mentions a text still loads.
 * `timeoutMs` is how long that page waits for it.
 */
export async function currentLegal(
  slug: LegalSlug,
  { env = settings(), fetch: get = fetch, timeoutMs = 3000 }: { env?: Env; fetch?: typeof fetch; timeoutMs?: number } = {},
): Promise<InForce | null> {
  if (operatorSetting(slug, env)) {
    const url = legalUrl(slug, { env });
    if (!url) return null;
    const isAgreement = slug === "host-agreement";
    const version = isAgreement ? env.NEXT_PUBLIC_HOST_AGREEMENT_VERSION?.trim() || "1" : "operator";
    return { docId: `${isAgreement ? "operator-" : ""}${slug}@${version}`, version, url, copyUrl: null, textUrl: null, inShort: [] };
  }

  const site = legalSite(env);
  if (!site) return null;
  try {
    // `next`: in the apps Next keeps the answer for five minutes, and the last good one while the site is down.
    const init = { signal: AbortSignal.timeout(timeoutMs), next: { revalidate: 300 } } as RequestInit;
    const response = await get(`${site}/current.json`, init);
    if (!response.ok) throw new Error(`it answered ${response.status}`);
    const current = ((await response.json()) as CurrentLegalFile)[slug]?.current;
    if (!current) return null;
    const { version, url, copyUrl, textUrl, inShort } = current;
    if (typeof version !== "string" || ![url, copyUrl, textUrl].every(webAddress) || !Array.isArray(inShort)) {
      throw new Error("its answer is malformed");
    }
    const language = slug === "privacy" || slug === "host-privacy" ? "/en" : "";
    return { docId: `${slug}@${version}${language}`, version, url, copyUrl, textUrl, inShort };
  } catch (error) {
    console.error(`legal site: no ${slug}:`, error instanceof Error ? error.message : error);
    return null;
  }
}
