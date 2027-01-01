import type { Queryable } from "@openbookings/db";
import { contentHash } from "./hash";
import { importedFacts } from "./import-facts";
import { parseLegalMarkdown } from "./markdown";
import type { LegalDocument, LegalLocale, LegalText } from "./types";

/** A published version as an app's repo has it. */
export type ImportEntry = {
  document: LegalDocument;
  version: string;
  /** YYYY-MM-DD */
  effectiveFrom: string;
  texts: { locale: LegalLocale; mdx: string; inShort: readonly string[]; status: LegalText["translationStatus"] }[];
};

/** The database has this version, but not with this content. */
export class ImportMismatchError extends Error {
  constructor(readonly versionId: string) {
    super(`${versionId} is already in the database with another text, date or translation status. A published text never changes: add a new version.`);
    this.name = "ImportMismatchError";
  }
}

/** An .mdx file as plain Markdown. Translators' notes are left out: they are not part of the text. */
export function convertMdx(mdx: string): { title: string; markdown: string } {
  const TITLE = /^export const title = "([^"]*)";$/m;
  const source = mdx.replace(/\r\n?/g, "\n");
  const title = source.match(TITLE)?.[1];
  if (!title) throw new Error("The file has no title");
  const body = source
    .replace(TITLE, "")
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/<DashList items=\{\[([\s\S]*?)\]\}\s*\/>/g, (_, items: string) => {
      const rows = JSON.parse(`[${items.trim().replace(/,$/, "")}]`) as string[];
      return `<DashList>\n\n${rows.map((row) => `- ${row}`).join("\n")}\n\n</DashList>`;
    });
  const markdown = `${body.trim()}\n`;
  parseLegalMarkdown(markdown);
  return { title, markdown };
}

/**
 * Puts published versions in the database, oldest first, each in a release of
 * its own. All or nothing: run it in a transaction. What is there already is
 * compared, never changed.
 */
export async function importLegalVersions(db: Queryable, oldestFirst: readonly ImportEntry[]): Promise<{ added: string[]; unchanged: string[] }> {
  // Inside a transaction now() stands still; on its own a statement starts at now().
  const { rows } = await db.query("SELECT now() = statement_timestamp() AS alone");
  if ((rows[0] as { alone: boolean }).alone) throw new Error("importLegalVersions needs a transaction");

  const added: string[] = [];
  const unchanged: string[] = [];
  const missing: (() => Promise<void>)[] = [];
  const sameDate = new Map<string, number>();

  for (const { document, version, effectiveFrom, texts } of oldestFirst) {
    const id = `${document}@${version}`;
    const facts = importedFacts(document, version);
    const converted = texts.map(({ locale, mdx, inShort, status }) => ({ locale, ...convertMdx(mdx), inShort: [...inShort], status }));
    const hash = contentHash({ document, version, facts, texts: converted });

    // Of versions with one date, the one announced last is in force. Counted for
    // every entry, so a later run gives the same times.
    const earlier = sameDate.get(`${document} ${effectiveFrom}`) ?? 0;
    sameDate.set(`${document} ${effectiveFrom}`, earlier + 1);

    // The hash leaves out the date and the translation status: compared on their own.
    const existing = (
      await db.query(
        `SELECT v.content_hash, r.effective_at = ($3::date::timestamp AT TIME ZONE 'Europe/Amsterdam') AS same_date,
                (SELECT jsonb_object_agg(t.locale, t.translation_status) FROM legal_texts t WHERE t.version_id = v.id) AS statuses
           FROM legal_versions v LEFT JOIN legal_releases r ON r.id = v.release_id
          WHERE v.document = $1 AND v.version = $2`,
        [document, version, effectiveFrom],
      )
    ).rows[0] as { content_hash: string | null; same_date: boolean | null; statuses: Record<string, string> | null } | undefined;
    if (existing) {
      const sameStatuses = converted.every(({ locale, status }) => existing.statuses?.[locale] === status);
      if (existing.content_hash !== hash || !existing.same_date || !sameStatuses) throw new ImportMismatchError(id);
      unchanged.push(id);
      continue;
    }

    added.push(id);
    missing.push(async () => {
      const insert = async (sql: string, values: unknown[]) => ((await db.query(sql, values)).rows[0] as { id: string }).id;
      const versionId = await insert(
        "INSERT INTO legal_versions (document, version, facts, content_hash) VALUES ($1, $2, $3, $4) RETURNING id",
        [document, version, JSON.stringify(facts), hash],
      );
      for (const { locale, title, markdown, inShort, status } of converted) {
        await db.query(
          `INSERT INTO legal_texts (version_id, locale, title, markdown, in_short, is_authoritative, translation_status)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [versionId, locale, title, markdown, inShort, locale === "en", status],
        );
      }
      const releaseId = await insert(
        `INSERT INTO legal_releases (status, effective_at, announced_at)
         SELECT 'announced', midnight, midnight - interval '1 hour' + $2 * interval '1 second'
           FROM (SELECT $1::date::timestamp AT TIME ZONE 'Europe/Amsterdam' AS midnight) d
         RETURNING id`,
        [effectiveFrom, earlier],
      );
      await db.query("UPDATE legal_versions SET release_id = $1 WHERE id = $2", [releaseId, versionId]);
    });
  }

  for (const write of missing) await write();
  return { added, unchanged };
}
