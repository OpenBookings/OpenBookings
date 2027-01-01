import type { Queryable } from "@openbookings/db";
import { isVersionName } from "./compare";
import { byVersion, legalTexts, listVersions } from "./read";
import { NoLegalVersionError, type LegalDocument, type LegalLocale, type ListedVersion } from "./types";

const NEVER_STORED = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

/** For an address that holds nothing. Not stored: the version may be published tomorrow. */
export const noLegalFile = () => new Response("Not found", { status: 404, headers: NEVER_STORED });

/** To sign-in and back. Relative: behind the proxy this server doesn't know its own address. */
export const signInFirst = (path: string) =>
  new Response(null, { status: 307, headers: { ...NEVER_STORED, Location: `/login?redirect=${encodeURIComponent(path)}` } });

/** An exact version as Markdown (.md) or as its facts (.json). Neither ever changes, so they may be kept for good. */
export async function legalFile(
  db: Queryable,
  { document, locale, version, format, visibility }: { document: LegalDocument; locale: LegalLocale; version: string; format: string; visibility: "public" | "private" },
): Promise<Response> {
  if (!isVersionName(version)) return noLegalFile();
  const headers = { "Cache-Control": `${visibility}, max-age=31536000, immutable`, "X-Robots-Tag": "noindex" };
  try {
    if (format === "json") {
      const { facts, contentHash } = await byVersion(db, document, version);
      return Response.json({ document, version, facts, contentHash }, { headers });
    }
    const text = format === "md" ? (await legalTexts(db, document, version)).find((t) => t.locale === locale) : undefined;
    return text ? new Response(text.markdown, { headers: { ...headers, "Content-Type": "text/markdown; charset=utf-8" } }) : noLegalFile();
  } catch (error) {
    if (error instanceof NoLegalVersionError) return noLegalFile();
    throw error;
  }
}

/** /legal/current.json: what is in force and what is coming, for CI. Version names and dates only, so it is public. */
export async function legalStatus(db: Queryable, documents: readonly LegalDocument[]): Promise<Response> {
  const entries = await Promise.all(
    documents.map(async (document) => {
      const versions = await listVersions(db, document);
      const pick = (status: ListedVersion["status"]) => {
        const found = versions.find((v) => v.status === status);
        return found ? { version: found.version, effectiveAt: found.effectiveAt } : null;
      };
      return [document, { inForce: pick("in_force"), upcoming: pick("upcoming") }];
    }),
  );
  return Response.json(Object.fromEntries(entries), { headers: NEVER_STORED });
}
