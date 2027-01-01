import type { Queryable } from "@openbookings/db";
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
