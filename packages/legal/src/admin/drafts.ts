import type { Queryable } from "@openbookings/db";
import { isVersionName } from "../compare";
import { valueProblem } from "../facts";
import { LegalMarkdownError, parseLegalMarkdown } from "../markdown";
import { inForce, legalTexts } from "../read";
import type { LegalDocument, LegalFacts, LegalText } from "../types";
import { LEGAL_LOCALE_LABELS } from "../ui/strings";
import { fillFacts } from "./text";

/** Days between announcing a material change and the day it takes effect, both as Amsterdam dates. Gives 30 full days. */
export const MATERIAL_NOTICE_DAYS = 31;

export type Draft = {
  id: string;
  document: LegalDocument;
  version: string;
  /** What changed, in the words the notice uses. */
  summary: string | null;
  facts: LegalFacts;
  texts: LegalText[];
  /** Goes up with every save. */
  revision: number;
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export async function listDrafts(db: Queryable): Promise<Pick<Draft, "id" | "document" | "version">[]> {
  const { rows } = await db.query("SELECT id, document, version FROM legal_versions WHERE release_id IS NULL ORDER BY document, version");
  return rows as Pick<Draft, "id" | "document" | "version">[];
}

/** Null when it is gone, or published. `lock`: nobody can change it until this transaction ends. */
export async function loadDraft(db: Queryable, id: string, { lock = false } = {}): Promise<Draft | null> {
  if (!UUID.test(id)) return null;
  const { rows } = await db.query(
    `SELECT id, document, version, summary, facts, revision FROM legal_versions WHERE id = $1 AND release_id IS NULL ${lock ? "FOR UPDATE" : ""}`,
    [id],
  );
  if (!rows[0]) return null;
  const texts = await db.query(
    `SELECT locale, title, markdown, in_short AS "inShort", is_authoritative AS "isAuthoritative", translation_status AS "translationStatus"
       FROM legal_texts WHERE version_id = $1 ORDER BY is_authoritative DESC, locale`,
    [id],
  );
  return { ...(rows[0] as Omit<Draft, "texts">), texts: texts.rows as LegalText[] };
}

/** The Host Agreement counts on from the version in force; the others are called after the first day they could take effect. */
async function freeName(db: Queryable, document: LegalDocument, current: string): Promise<string> {
  const { rows } = await db.query(
    `SELECT to_char((now() AT TIME ZONE 'Europe/Amsterdam')::date + $2::int, 'YYYY-MM-DD') AS day,
            (SELECT array_agg(version) FROM legal_versions WHERE document = $1) AS taken`,
    [document, MATERIAL_NOTICE_DAYS],
  );
  const { day, taken } = rows[0] as { day: string; taken: string[] };
  const [, major, minor] = current.match(/^(\d+)\.(\d+)$/) ?? [];
  for (let n = 1; ; n++) {
    const name = major ? `${major}.${Number(minor) + n}` : n === 1 ? day : `${day}.${n}`;
    if (!taken.includes(name)) return name;
  }
}

/** A new draft with the text in force, so that a comparison shows exactly what was changed. Needs a transaction. */
export async function startDraft(db: Queryable, document: LegalDocument): Promise<string> {
  const current = await inForce(db, document);
  const texts = await legalTexts(db, document, current.version);
  const { rows } = await db.query("INSERT INTO legal_versions (document, version, facts) VALUES ($1, $2, $3) RETURNING id", [
    document,
    await freeName(db, document, current.version),
    JSON.stringify(current.facts),
  ]);
  const { id } = rows[0] as { id: string };
  for (const t of texts) {
    await db.query(
      `INSERT INTO legal_texts (version_id, locale, title, markdown, in_short, is_authoritative, translation_status) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, t.locale, t.title, t.markdown, t.inShort, t.isAuthoritative, t.translationStatus],
    );
  }
  return id;
}

function problemsOf(draft: Draft): string[] {
  const texts = draft.texts.flatMap((text) => {
    const language = LEGAL_LOCALE_LABELS[text.locale];
    if (!text.title.trim()) return [`${language}: the title is empty`];
    try {
      parseLegalMarkdown(fillFacts(text.markdown, draft.facts, text.locale));
      return [];
    } catch (error) {
      if (error instanceof LegalMarkdownError) return [`${language}: ${error.message}`];
      throw error;
    }
  });
  const facts = Object.entries(draft.facts).flatMap(([name, value]) => valueProblem(draft.document, name, value) ?? []);
  return [...(isVersionName(draft.version) ? [] : ["the name can only have letters, digits, dots and dashes"]), ...facts, ...texts];
}

/** Saves a draft, or says why not and changes nothing. Needs a transaction. */
export async function saveDraft(db: Queryable, draft: Draft): Promise<string[]> {
  const stored = await loadDraft(db, draft.id, { lock: true });
  if (!stored) return ["This draft is gone, or already announced."];
  if (stored.revision !== draft.revision) return ["Someone saved this draft after you opened it. Copy your text and reload."];
  const locales = (texts: LegalText[]) => texts.map((t) => t.locale).sort().join();
  if (locales(stored.texts) !== locales(draft.texts)) return ["the languages of a draft can't change"];
  const problems = problemsOf({ ...draft, document: stored.document });
  if (problems.length > 0) return problems;
  const { rows } = await db.query("SELECT 1 FROM legal_versions WHERE document = $1 AND version = $2 AND id <> $3", [stored.document, draft.version, draft.id]);
  if (rows.length > 0) return [`${draft.version} is already a version`];

  await db.query("UPDATE legal_versions SET version = $2, summary = $3, facts = $4, revision = revision + 1 WHERE id = $1", [
    draft.id,
    draft.version,
    draft.summary?.trim() || null,
    JSON.stringify(draft.facts),
  ]);
  for (const t of draft.texts) {
    await db.query("UPDATE legal_texts SET title = $3, markdown = $4, in_short = $5, translation_status = $6 WHERE version_id = $1 AND locale = $2", [
      draft.id,
      t.locale,
      t.title.trim(),
      t.markdown.replace(/\r\n?/g, "\n"),
      t.inShort,
      t.translationStatus,
    ]);
  }
  return [];
}

/** False when there is no such draft. */
export async function deleteDraft(db: Queryable, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  const { rows } = await db.query("DELETE FROM legal_versions WHERE id = $1 AND release_id IS NULL RETURNING id", [id]);
  return rows.length > 0;
}
