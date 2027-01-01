import type { Queryable } from "@openbookings/db";
import { documentFacts, factProblems, LEGAL_FACTS, type FactKey } from "../facts";
import { contentHash } from "../hash";
import { LegalMarkdownError, parseLegalMarkdown } from "../markdown";
import { LEGAL_DOCUMENT_LABELS, LEGAL_DOCUMENTS, type ChangeType, type LegalDocument, type LegalFacts, type LegalText } from "../types";
import { LEGAL_LOCALE_LABELS } from "../ui/strings";
import type { RunningApp } from "./apps";
import { loadDraft, MATERIAL_NOTICE_DAYS, type Draft } from "./drafts";
import { fillFacts, sectionIds, textProblems } from "./text";

export type { RunningApp } from "./apps";

export const URGENT_GROUNDS = { legal_duty: "A legal duty that leaves no time", sudden_danger: "A sudden danger, such as fraud or a data breach" } as const;

export type ReleaseInput = {
  /** With the revision somebody looked at: a draft that changed since is refused. */
  drafts: { id: string; revision: number }[];
  changeType: ChangeType;
  urgentGround: keyof typeof URGENT_GROUNDS | null;
  /** What its recipients read about why it is urgent. */
  explanation: string | null;
  /** YYYY-MM-DD: it takes effect when this day starts in Amsterdam. */
  day: string;
};

type By = { actor: string; reason: string };
/** `error` also lands in the audit log (runDangerous). */
export type Refused = { ok: false; error: string };

const label = (document: LegalDocument) => LEGAL_DOCUMENT_LABELS[document];

/** The app that shows a document. */
const siteOf = (document: LegalDocument) => (document.startsWith("host-") ? "business" : "web");

/** Whether the day exists, and how many days ahead it is in Amsterdam. */
async function daysAhead(db: Queryable, day: string): Promise<{ days: number; first: (ahead: number) => string } | null> {
  const date = new Date(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) return null;
  const { rows } = await db.query(`SELECT to_char(now() AT TIME ZONE 'Europe/Amsterdam', 'YYYY-MM-DD') AS today`);
  const today = Date.parse(`${(rows[0] as { today: string }).today}T00:00:00Z`);
  return { days: (date.getTime() - today) / 86_400_000, first: (ahead) => new Date(today + ahead * 86_400_000).toISOString().slice(0, 10) };
}

function versionProblems(draft: Draft, texts: LegalText[] | LegalMarkdownError): string[] {
  const name = label(draft.document);
  const missing = documentFacts(draft.document).filter((key) => draft.facts[key] === undefined);
  const own = [
    ...(draft.summary?.trim() ? [] : [`${name}: the summary is empty`]),
    ...missing.map((key) => `${name}: ${LEGAL_FACTS[key].label} is not filled in`),
  ];
  if (texts instanceof LegalMarkdownError) return [...own, `${name}: ${texts.message}`];

  const sections = new Map<string, string>();
  const perText = texts.flatMap((text) => {
    const found = textProblems(text.markdown);
    try {
      sections.set(text.locale, sectionIds(parseLegalMarkdown(text.markdown)).join());
    } catch {
      // textProblems says so already.
    }
    const differs = sections.has("en") && sections.has(text.locale) && sections.get("en") !== sections.get(text.locale);
    return [...found, ...(differs ? ["the sections are not the same as in English"] : []), ...(sections.has(text.locale) ? factProblems(draft.document, text.markdown, draft.facts, text.locale) : [])].map(
      (problem) => `${name}, ${LEGAL_LOCALE_LABELS[text.locale]}: ${problem}`,
    );
  });
  return [...own, ...perText];
}

type Published = { document: LegalDocument; version: string; facts: LegalFacts; upcoming: boolean; later: boolean };

/** What applies now and from `day` on, per document, newest first. */
async function publishedFrom(db: Queryable, day: string): Promise<Published[]> {
  const { rows } = await db.query(
    `SELECT document, version, facts, effective_at > now() AS upcoming,
            effective_at > ($1::date::timestamp AT TIME ZONE 'Europe/Amsterdam') AS later
       FROM legal_published_versions WHERE status = 'announced'
      ORDER BY document, effective_at DESC, announced_at DESC`,
    [day],
  );
  const all = rows as Published[];
  const applies = (document: LegalDocument) => all.find((v) => v.document === document && !v.later);
  return all.filter((v) => v.later || v.upcoming || v === applies(v.document));
}

/** The same point can't say two things in two texts that apply at the same time. */
function conflicts(drafts: Draft[], published: Published[]): string[] {
  const inRelease = new Map(drafts.map((d) => [d.document, d]));
  return (Object.keys(LEGAL_FACTS) as FactKey[]).flatMap((key) => {
    const documents = LEGAL_DOCUMENTS.filter((document) => documentFacts(document).includes(key));
    return documents.flatMap((document, i) => {
      const draft = inRelease.get(document);
      const value = draft?.facts[key];
      if (!draft || value === undefined) return [];
      const others = documents.flatMap((other, j) => {
        const same = inRelease.get(other);
        // Two drafts are compared once.
        if (same) return j > i ? [{ name: label(other), value: same.facts[key] }] : [];
        return published
          .filter((v) => v.document === other)
          .reverse()
          .map((v) => ({ name: `${label(other)} ${v.version}`, value: v.facts[key] }));
      });
      return others
        .filter((other) => other.value !== undefined && other.value !== value)
        .map((other) => `${LEGAL_FACTS[key].label}: ${label(document)} says ${value}, ${other.name} says ${other.value}`);
    });
  });
}

const sameFacts = (a: LegalFacts, b: LegalFacts) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => a[key as FactKey] === b[key as FactKey]);

/**
 * Everything that keeps these drafts from being announced, and the versions as
 * they would be locked, with their numbers filled in.
 */
export async function checkRelease(
  db: Queryable,
  { drafts: picked, changeType, urgentGround, explanation, day }: ReleaseInput,
  apps: RunningApp[],
  { lock = false } = {},
): Promise<{ problems: string[]; versions: Draft[] }> {
  const stop = (...problems: string[]) => ({ problems, versions: [] });
  if (picked.length === 0) return stop("pick at least one draft");
  const drafts: Draft[] = [];
  // In one order, so two announcements can't wait for each other.
  for (const { id, revision } of [...picked].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const draft = await loadDraft(db, id, { lock });
    if (!draft) return stop("a draft is gone, or already announced");
    if (draft.revision !== revision) return stop(`${label(draft.document)}: changed after you opened it. Look at it again.`);
    if (drafts.some((d) => d.document === draft.document)) return stop(`${label(draft.document)} is in this release twice`);
    drafts.push(draft);
  }
  drafts.sort((a, b) => LEGAL_DOCUMENTS.indexOf(a.document) - LEGAL_DOCUMENTS.indexOf(b.document));
  const date = await daysAhead(db, day);
  if (!date) return stop("pick a date");
  if (!["material", "editorial", "urgent"].includes(changeType)) return stop("pick a type of change");

  const problems: string[] = [];
  const notice = changeType === "material" ? MATERIAL_NOTICE_DAYS : 1;
  if (date.days < notice) problems.push(`the date is ${notice === 1 ? "tomorrow or later" : `at least ${notice} days ahead`}: ${date.first(notice)}${notice === 1 ? "" : " or later"}`);
  if (changeType === "urgent") {
    if (!urgentGround || !Object.hasOwn(URGENT_GROUNDS, urgentGround)) problems.push("an urgent change needs one of the two legal grounds");
    if (!explanation?.trim()) problems.push("an urgent change needs an explanation");
  } else if (urgentGround || explanation?.trim()) {
    problems.push("only an urgent change has a legal ground");
  }

  const published = await publishedFrom(db, day);
  const versions: Draft[] = [];
  for (const draft of drafts) {
    const name = label(draft.document);
    if (published.some((v) => v.document === draft.document && v.upcoming)) problems.push(`${name} already has an upcoming version`);
    const current = published.find((v) => v.document === draft.document && !v.upcoming);
    if (changeType === "editorial" && !(current && sameFacts(current.facts, draft.facts))) problems.push(`${name}: an editorial change can't change a fact`);
    let texts: LegalText[] | LegalMarkdownError;
    try {
      texts = draft.texts.map((t) => ({ ...t, markdown: fillFacts(t.markdown, draft.facts, t.locale) }));
      versions.push({ ...draft, texts });
    } catch (error) {
      if (!(error instanceof LegalMarkdownError)) throw error;
      texts = error;
    }
    problems.push(...versionProblems(draft, texts));
  }
  problems.push(...conflicts(drafts, published));

  const rules = [...new Set(drafts.flatMap((d) => d.facts.cancellationPolicy ?? []))];
  if (apps.length === 0) problems.push("no app was asked which rules it knows");
  for (const { app, policyVersions, fromDatabase } of apps) {
    const shown = drafts.filter((d) => siteOf(d.document) === app);
    if ((rules.length > 0 && !policyVersions) || (shown.length > 0 && !fromDatabase)) {
      problems.push(`${app} doesn't answer`);
      continue;
    }
    // Otherwise release day changes nothing there, and the links in the email lead nowhere.
    for (const { document } of shown) if (!fromDatabase!.includes(document)) problems.push(`${app} doesn't read the ${label(document)} from the database. Set LEGAL_SOURCE first.`);
    for (const rule of rules) if (!policyVersions!.includes(rule)) problems.push(`${app} doesn't know ${rule} yet. Deploy it first.`);
  }
  return { problems, versions };
}

/** Who a change to these documents is for, one row per address, in $1's documents. */
const RECIPIENTS = `
  SELECT lower(u.email) AS email, u.id AS user_id, d AS document,
         (SELECT min(m."organizationId") FROM "member" m WHERE m."userId" = u.id) AS organization_id
    FROM "user" u CROSS JOIN unnest($1::text[]) AS d
   WHERE u.deleted_at IS NULL
     AND CASE d
           WHEN 'host-agreement' THEN EXISTS (
             SELECT 1 FROM "member" m WHERE m."userId" = u.id AND string_to_array(replace(m.role, ' ', ''), ',') && ARRAY['owner', 'admin'])
           WHEN 'host-privacy' THEN u.account_type = 'business'
           ELSE u.account_type = 'private'
         END`;

/** How many addresses would get the notice. */
export async function countRecipients(db: Queryable, documents: LegalDocument[]): Promise<number> {
  const { rows } = await db.query(`SELECT count(DISTINCT email)::int AS n FROM (${RECIPIENTS}) r`, [documents]);
  return (rows[0] as { n: number }).n;
}

/** Writes down what happened and queues its emails, in the same transaction. */
async function record(db: Queryable, releaseId: string, event: "announced" | "postponed" | "withdrawn", by: By, dates: { old: Date | null; new: Date | null }): Promise<void> {
  const { rows } = await db.query(
    `INSERT INTO legal_events (release_id, event, actor, reason, old_effective_at, new_effective_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [releaseId, event, by.actor, by.reason, dates.old, dates.new],
  );
  const versions = await db.query(
    `SELECT v.document FROM legal_versions v JOIN legal_releases r ON r.id = v.release_id WHERE r.id = $1 AND r.change_type <> 'editorial'`,
    [releaseId],
  );
  const documents = (versions.rows as { document: LegalDocument }[]).map((v) => v.document);
  if (documents.length === 0) return;
  // Who was told before, and who it is for now: someone who joined since was told the date too.
  await db.query(
    `INSERT INTO legal_notices (event_id, email, user_id, organization_id, documents)
     SELECT $2, email, min(user_id), min(organization_id), array_agg(DISTINCT document ORDER BY document)
       FROM (${RECIPIENTS}
             UNION ALL
             SELECT n.email, n.user_id, unnest(n.documents), n.organization_id
               FROM legal_notices n JOIN legal_events e ON e.id = n.event_id
              WHERE e.release_id = $3 AND n.email IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM "user" u WHERE u.id = n.user_id AND u.deleted_at IS NOT NULL)) r
      GROUP BY email`,
    [documents, (rows[0] as { id: string }).id, releaseId],
  );
}

/**
 * Locks the drafts as one release and queues the emails. Needs a transaction;
 * when it is refused, nothing was written.
 */
export async function announce(db: Queryable, input: ReleaseInput, by: By, apps: RunningApp[]): Promise<{ ok: true; releaseId: string } | Refused> {
  // All four: the facts of the others are part of the check.
  for (const document of [...LEGAL_DOCUMENTS].sort()) await db.query("SELECT pg_advisory_xact_lock(hashtext('legal:' || $1))", [document]);
  const { problems, versions } = await checkRelease(db, input, apps, { lock: true });
  if (problems.length > 0) return { ok: false, error: problems.join("\n") };

  const urgent = input.changeType === "urgent";
  const { rows } = await db.query(
    `INSERT INTO legal_releases (status, change_type, urgent_ground, explanation, effective_at, announced_at)
     VALUES ('announced', $1, $2, $3, $4::date::timestamp AT TIME ZONE 'Europe/Amsterdam', now()) RETURNING id, effective_at`,
    [input.changeType, urgent ? input.urgentGround : null, urgent ? input.explanation!.trim() : null, input.day],
  );
  const release = rows[0] as { id: string; effective_at: Date };
  for (const version of versions) {
    for (const t of version.texts) {
      await db.query("UPDATE legal_texts SET markdown = $3 WHERE version_id = $1 AND locale = $2", [version.id, t.locale, t.markdown]);
    }
    await db.query("UPDATE legal_versions SET release_id = $2, content_hash = $3 WHERE id = $1", [version.id, release.id, contentHash(version)]);
  }
  await record(db, release.id, "announced", by, { old: null, new: release.effective_at });
  return { ok: true, releaseId: release.id };
}

/** The date of a release that hasn't started, locked until the transaction ends. */
async function upcomingRelease(db: Queryable, releaseId: string): Promise<Date | null> {
  const { rows } = await db.query(`SELECT effective_at FROM legal_releases WHERE id = $1 AND status = 'announced' AND effective_at > clock_timestamp() FOR UPDATE`, [releaseId]);
  return (rows[0] as { effective_at: Date } | undefined)?.effective_at ?? null;
}
const TOO_LATE: Refused = { ok: false, error: "this release is not upcoming any more" };

/** Moves a whole release to a later day, and tells everyone. Needs a transaction. */
export async function postpone(db: Queryable, releaseId: string, day: string, by: By): Promise<{ ok: true } | Refused> {
  const old = await upcomingRelease(db, releaseId);
  if (!old) return TOO_LATE;
  if (!(await daysAhead(db, day))) return { ok: false, error: "pick a date" };
  const { rows } = await db.query(
    `UPDATE legal_releases SET effective_at = $2::date::timestamp AT TIME ZONE 'Europe/Amsterdam'
      WHERE id = $1 AND effective_at < $2::date::timestamp AT TIME ZONE 'Europe/Amsterdam' RETURNING effective_at`,
    [releaseId, day],
  );
  if (!rows[0]) return { ok: false, error: "the new date is later than the one announced" };
  await record(db, releaseId, "postponed", by, { old, new: (rows[0] as { effective_at: Date }).effective_at });
  return { ok: true };
}

/** Takes a release back before it starts, and tells everyone. Its texts stay readable. Needs a transaction. */
export async function withdraw(db: Queryable, releaseId: string, by: By): Promise<{ ok: true } | Refused> {
  const old = await upcomingRelease(db, releaseId);
  if (!old) return TOO_LATE;
  await db.query("UPDATE legal_releases SET status = 'withdrawn' WHERE id = $1", [releaseId]);
  await record(db, releaseId, "withdrawn", by, { old, new: null });
  return { ok: true };
}
