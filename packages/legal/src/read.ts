import type { Queryable } from "@openbookings/db";
import { POLICY_VERSION, policyVersionOf, UnknownPolicyVersionError, type PolicyVersion } from "@openbookings/pricing";
import { legalSource } from "./source";
import { NoLegalVersionError, type ListedVersion, type LegalDocument, type LegalText, type LegalVersion } from "./types";

// Only the legal_published_* views: they leave drafts out.
const VERSION = `document, version, effective_at AS "effectiveAt", content_hash AS "contentHash", facts`;

async function first(db: Queryable, sql: string, values: unknown[]): Promise<LegalVersion | null> {
  const { rows } = await db.query(sql, values);
  return (rows[0] as LegalVersion | undefined) ?? null;
}

/** The version in force, by the database's clock unless `at` is given. */
export async function inForce(db: Queryable, document: LegalDocument, at?: Date): Promise<LegalVersion> {
  const found = await first(
    db,
    `SELECT ${VERSION} FROM legal_published_versions
      WHERE document = $1 AND status = 'announced' AND effective_at <= COALESCE($2::timestamptz, now())
      ORDER BY effective_at DESC, announced_at DESC LIMIT 1`,
    [document, at ?? null],
  );
  if (!found) throw new NoLegalVersionError(document, null);
  return found;
}

/** `inForce` for several documents, in one query: they can't be from two sides of midnight. */
export async function inForceOf(db: Queryable, documents: readonly LegalDocument[], at?: Date): Promise<Map<LegalDocument, LegalVersion>> {
  if (documents.length === 0) return new Map();
  const { rows } = await db.query(
    `SELECT DISTINCT ON (document) ${VERSION} FROM legal_published_versions
      WHERE document = ANY($1) AND status = 'announced' AND effective_at <= COALESCE($2::timestamptz, now())
      ORDER BY document, effective_at DESC, announced_at DESC`,
    [documents, at ?? null],
  );
  const found = new Map((rows as LegalVersion[]).map((v) => [v.document, v]));
  const missing = documents.find((document) => !found.has(document));
  if (missing) throw new NoLegalVersionError(missing, null);
  return found;
}

/** The cancellation rules a Host Agreement names. Throws rather than guess. */
export function agreementPolicy({ document, version, facts }: Pick<LegalVersion, "document" | "version" | "facts">): PolicyVersion {
  const named = facts.cancellationPolicy;
  if (!named) throw new Error(`${document} ${version} names no cancellation rules`);
  const known = policyVersionOf(named);
  if (!known) throw new UnknownPolicyVersionError(named);
  return known;
}

/** The rules a booking made now gets: the ones the Host Agreement in force names, or the code's while that text is in the repo. */
export async function policyInForce(db: Queryable): Promise<PolicyVersion> {
  return legalSource("host-agreement") === "db" ? agreementPolicy(await inForce(db, "host-agreement")) : POLICY_VERSION;
}

/**
 * The policy a cookie choice made at `at` (now when not given) is about ("privacy@2026-12-29/en"); null
 * when there is none in force. Undefined while its pages come from the repo:
 * the page that showed the banner names it then.
 */
export async function policyForConsent(db: Queryable, document: "privacy" | "host-privacy", at?: Date): Promise<string | null | undefined> {
  if (legalSource(document) === "repo") return undefined;
  const found = (await listVersions(db, document, at)).find((v) => v.status === "in_force");
  return found ? `${document}@${found.version}/en` : null;
}

/** An exact version, however old, withdrawn ones included. */
export async function byVersion(db: Queryable, document: LegalDocument, version: string): Promise<LegalVersion> {
  const found = await first(db, `SELECT ${VERSION} FROM legal_published_versions WHERE document = $1 AND version = $2`, [document, version]);
  if (!found) throw new NoLegalVersionError(document, version);
  return found;
}

/** Announced and not in force yet. The database allows one per document. */
export async function upcoming(db: Queryable, document: LegalDocument): Promise<LegalVersion | null> {
  return first(
    db,
    `SELECT ${VERSION} FROM legal_published_versions WHERE document = $1 AND status = 'announced' AND effective_at > now()`,
    [document],
  );
}

/**
 * Every published version, newest first, each with its status. One query, so a
 * page that needs the current and the upcoming one can't contradict itself at
 * midnight.
 */
export async function listVersions(db: Queryable, document: LegalDocument, at?: Date): Promise<ListedVersion[]> {
  const { rows } = await db.query(
    `SELECT ${VERSION}, summary, change_type AS "changeType",
            CASE WHEN status = 'withdrawn' THEN 'withdrawn'
                 WHEN NOT started THEN 'upcoming'
                 WHEN row_number() OVER (PARTITION BY status, started ORDER BY effective_at DESC, announced_at DESC) = 1 THEN 'in_force'
                 ELSE 'replaced' END AS status
       FROM (SELECT *, effective_at <= COALESCE($2::timestamptz, now()) AS started
               FROM legal_published_versions WHERE document = $1) v
      ORDER BY effective_at DESC, announced_at DESC`,
    [document, at ?? null],
  );
  return rows as ListedVersion[];
}

/** What a version replaced, or will replace: the one before it that took effect. `versions` as `listVersions` gives them. */
export function versionBefore(versions: readonly ListedVersion[], version: string): ListedVersion | undefined {
  return versions.slice(versions.findIndex((v) => v.version === version) + 1).find((v) => v.status !== "withdrawn");
}

/** Every version that has taken effect, newest first, with its authoritative text: the first is in force. */
export async function textsSoFar(db: Queryable, document: LegalDocument): Promise<(LegalVersion & { title: string; markdown: string })[]> {
  const { rows } = await db.query(
    `SELECT ${VERSION}, title, markdown FROM legal_published_versions JOIN legal_published_texts USING (document, version)
      WHERE document = $1 AND status = 'announced' AND effective_at <= now() AND is_authoritative
      ORDER BY effective_at DESC, announced_at DESC`,
    [document],
  );
  if (rows.length === 0) throw new NoLegalVersionError(document, null);
  return rows as (LegalVersion & { title: string; markdown: string })[];
}

/** The texts of an exact version, the authoritative one first. */
export async function legalTexts(db: Queryable, document: LegalDocument, version: string): Promise<LegalText[]> {
  const { rows } = await db.query(
    `SELECT locale, title, markdown, in_short AS "inShort", is_authoritative AS "isAuthoritative", translation_status AS "translationStatus"
       FROM legal_published_texts WHERE document = $1 AND version = $2
      ORDER BY is_authoritative DESC, locale`,
    [document, version],
  );
  if (rows.length === 0) throw new NoLegalVersionError(document, version);
  return rows as LegalText[];
}
