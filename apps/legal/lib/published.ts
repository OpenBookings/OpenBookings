import { LEGAL_SLUGS, type CurrentLegalFile, type LegalSlug, type PublishedLegal } from "@openbookings/site-config/legal";
import { getPayload } from "payload";
import { DOCUMENT_TITLES } from "@/collections/versions";
import { amsterdamToday, pickInForce } from "@/lib/in-force";
import { copyHtml } from "@/lib/render";
import config from "@/payload.config";
import type { Version } from "@/payload-types";

export { DOCUMENT_TITLES };

export const isLegalSlug = (slug: string): slug is LegalSlug => (LEGAL_SLUGS as readonly string[]).includes(slug);

/** A published version. `effectiveFrom` is a day (YYYY-MM-DD). */
export type Published = Omit<Version, "publishedAt"> & { publishedAt: string };

const asPublished = (v: Version): Published => ({ ...v, effectiveFrom: v.effectiveFrom.slice(0, 10), publishedAt: v.publishedAt! });

/** Every published version. As a visitor (`overrideAccess: false`), so a draft can't come along. */
async function allPublished(): Promise<Published[]> {
  const payload = await getPayload({ config });
  const { docs } = await payload.find({ collection: "versions", overrideAccess: false, pagination: false, depth: 0 });
  return docs.map(asPublished);
}

export type DocumentVersions = { all: Published[]; current: Published | null; upcoming: Published[] };

/** One document's published versions, newest first, and which one is in force. */
export async function documentVersions(slug: LegalSlug): Promise<DocumentVersions> {
  const all = (await allPublished()).filter((v) => v.document === slug);
  return {
    all: all.toSorted((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom) || b.publishedAt.localeCompare(a.publishedAt)),
    ...pickInForce(all, amsterdamToday(new Date())),
  };
}

/** One published version, or null. For the routes, which take whatever is in the address. */
export async function findPublished(document: string, version: string): Promise<Published | null> {
  if (!isLegalSlug(document)) return null;
  return (await documentVersions(document)).all.find((v) => v.version === version) ?? null;
}

function siteUrl(): string {
  const url = process.env.NEXT_PUBLIC_LEGAL_SITE_URL;
  if (!url) throw new Error("NEXT_PUBLIC_LEGAL_SITE_URL is not set");
  return url.replace(/\/+$/, "");
}

export const versionUrl = (v: Published) => `${siteUrl()}/${v.document}/v/${v.version}`;

export const copyOf = (v: Published) =>
  copyHtml({ title: DOCUMENT_TITLES[v.document], version: v.version, effectiveFrom: v.effectiveFrom, url: versionUrl(v), text: v.text });

function describe(v: Published): PublishedLegal {
  const url = versionUrl(v);
  return {
    version: v.version,
    effectiveFrom: v.effectiveFrom,
    url,
    copyUrl: `${url}/copy.html`,
    textUrl: `${url}/text.md`,
    inShort: (v.inShort ?? []).map((l) => l.line),
    numbers: Object.fromEntries((v.keyNumbers ?? []).map((n) => [n.key, n.value])),
  };
}

/** What `/current.json` answers. */
export async function currentLegalFile(): Promise<CurrentLegalFile> {
  const all = await allPublished();
  const today = amsterdamToday(new Date());
  return Object.fromEntries(
    LEGAL_SLUGS.map((slug) => {
      const { current, upcoming } = pickInForce(all.filter((v) => v.document === slug), today);
      return [slug, { current: current && describe(current), upcoming: upcoming.map(describe) }];
    }),
  );
}
