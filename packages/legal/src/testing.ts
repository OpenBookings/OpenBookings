/** Shared by the suites that publish legal texts, here and in the apps. */
import { evaluate } from "@mdx-js/mdx";
import { Client } from "pg";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as jsxRuntime from "react/jsx-runtime";
import remarkGfm from "remark-gfm";
import { applyPendingMigrations, connectionString } from "@openbookings/db/testing";
import { contentHash } from "./hash";
import type { ChangeType, LegalDocument, LegalFacts, LegalLocale, LegalText } from "./types";
import { LegalBody, legalMdxComponents, Meta } from "./ui";

/** A connection in a transaction that is never committed, with the legal tables ready. */
export async function legalTestDb(): Promise<Client> {
  const db = new Client({ connectionString });
  await db.connect();
  return db;
}

export async function beginLegalTest(db: Client): Promise<void> {
  await db.query("BEGIN");
  await applyPendingMigrations(db);
  // These suites lock the same documents, in any order: one at a time.
  await db.query("SELECT pg_advisory_xact_lock(hashtext('legal-tests'))");
}

type Draft = { document: LegalDocument; version: string; facts?: LegalFacts; summary?: string; texts?: Partial<LegalText>[] };

export async function draftVersion(db: Client, { document, version, facts = {}, summary, texts = [{}] }: Draft): Promise<string> {
  const full = texts.map(
    (t): LegalText => ({ locale: "en", title: "Title", markdown: `Text of ${version}`, inShort: [], isAuthoritative: (t.locale ?? "en") === "en", translationStatus: "translated", ...t }),
  );
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO legal_versions (document, version, summary, facts, content_hash) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [document, version, summary ?? null, JSON.stringify(facts), contentHash({ document, version, facts, texts: full })],
  );
  for (const t of full) {
    await db.query(
      `INSERT INTO legal_texts (version_id, locale, title, markdown, in_short, is_authoritative, translation_status) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [rows[0]!.id, t.locale, t.title, t.markdown, t.inShort, t.isAuthoritative, t.translationStatus],
    );
  }
  return rows[0]!.id;
}

/** Publishes versions on one date (an instant that is midnight in Amsterdam). A past date makes it an imported release. */
export async function publish(db: Client, effectiveAt: string, drafts: Draft[], opts: { announcedAt?: string; changeType?: ChangeType } = {}): Promise<string> {
  const past = new Date(effectiveAt).getTime() <= Date.now();
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO legal_releases (status, change_type, effective_at, announced_at)
     VALUES ('announced', $1, $2::timestamptz, COALESCE($3::timestamptz, LEAST(now(), $2::timestamptz - interval '1 hour'))) RETURNING id`,
    [past ? null : (opts.changeType ?? "material"), effectiveAt, opts.announcedAt ?? null],
  );
  for (const draft of drafts) {
    await db.query(`UPDATE legal_versions SET release_id = $1 WHERE id = $2`, [rows[0]!.id, await draftVersion(db, draft)]);
  }
  return rows[0]!.id;
}

/** White space between tags is not part of the page; MDX leaves some, we don't. */
const tidy = (html: string) => html.replace(/>\s+</g, "><").trim();

/** An .mdx file as the legal pages show it today. */
export async function htmlFromMdx(mdx: string, locale: LegalLocale): Promise<{ title: string; html: string }> {
  const components = { ...legalMdxComponents, Meta: (props: ComponentProps<typeof Meta>) => createElement(Meta, { ...props, locale }) };
  const { default: Body, title } = await evaluate(mdx, { ...jsxRuntime, remarkPlugins: [remarkGfm] });
  return { title: title as string, html: tidy(renderToStaticMarkup(createElement(Body, { components }))) };
}

/** A stored text as the legal pages show it. */
export const htmlFromDb = (markdown: string, locale: LegalLocale) => tidy(renderToStaticMarkup(createElement(LegalBody, { markdown, locale })));

/** Midnight in Amsterdam, this many days from today: 0 is in force, 40 is upcoming. */
export async function midnight(db: Client, days: number): Promise<string> {
  const { rows } = await db.query<{ at: Date }>(
    `SELECT ((now() AT TIME ZONE 'Europe/Amsterdam')::date + $1::int)::timestamp AT TIME ZONE 'Europe/Amsterdam' AS at`,
    [days],
  );
  return rows[0]!.at.toISOString();
}

/** For the rest of this transaction the database has no legal text, as on a new install. */
export async function emptyLegalTables(db: Client): Promise<void> {
  // Without the locks that would refuse it; the rollback brings everything back.
  for (const table of ["legal_notices", "legal_events", "legal_texts", "legal_versions", "legal_releases"]) {
    await db.query(`ALTER TABLE ${table} DISABLE TRIGGER USER`);
    await db.query(`DELETE FROM ${table}`);
    await db.query(`ALTER TABLE ${table} ENABLE TRIGGER USER`);
  }
}
