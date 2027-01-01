import type { Queryable } from "@openbookings/db";
import { compareTexts, type SectionChange } from "../compare";
import type { FactKey } from "../facts";
import { inForce, legalTexts } from "../read";
import type { ChangeType, LegalDocument, LegalLocale } from "../types";
import type { Draft } from "./drafts";
import { fillFacts } from "./text";

export type Release = {
  id: string;
  changeType: ChangeType;
  status: "upcoming" | "started" | "withdrawn";
  effectiveAt: Date;
  versions: { document: LegalDocument; version: string }[];
  /** Emails, over all its announcements. */
  notices: Partial<Record<"queued" | "sent" | "delivered" | "failed" | "skipped", number>>;
  /** Who a notice didn't reach, until the addresses are cleared: the first hundred. */
  failed: string[];
};

/** Everything announced from the admin console, newest first. The imported texts have no type of change. */
export async function listReleases(db: Queryable): Promise<Release[]> {
  const { rows } = await db.query(
    `SELECT r.id, r.change_type AS "changeType", r.effective_at AS "effectiveAt",
            CASE WHEN r.status = 'withdrawn' THEN 'withdrawn' WHEN r.effective_at > now() THEN 'upcoming' ELSE 'started' END AS status,
            (SELECT json_agg(json_build_object('document', v.document, 'version', v.version) ORDER BY v.document)
               FROM legal_versions v WHERE v.release_id = r.id) AS versions,
            COALESCE((SELECT json_object_agg(s.status, s.n) FROM (
               SELECT n.status, count(*)::int AS n FROM legal_notices n JOIN legal_events e ON e.id = n.event_id
                WHERE e.release_id = r.id GROUP BY n.status) s), '{}') AS notices,
            ARRAY(SELECT DISTINCT n.email FROM legal_notices n JOIN legal_events e ON e.id = n.event_id
                   WHERE e.release_id = r.id AND n.status = 'failed' AND n.email IS NOT NULL ORDER BY n.email LIMIT 100) AS failed
       FROM legal_releases r WHERE r.change_type IS NOT NULL
      ORDER BY r.announced_at DESC`,
  );
  return rows as Release[];
}

export type DraftChanges = {
  /** The version in force. */
  from: string;
  /** Only the sections that differ; `title` and `inShort` are null when they stay. */
  texts: { locale: LegalLocale; title: { from: string; to: string } | null; inShort: { from: string[]; to: string[] } | null; sections: SectionChange[] }[];
  facts: { key: FactKey; from: number | string | undefined; to: number | string | undefined }[];
};

/** What a draft changes for someone who has the version in force. Throws LegalMarkdownError on a text that can't be read. */
export async function draftChanges(db: Queryable, draft: Draft): Promise<DraftChanges> {
  const current = await inForce(db, draft.document);
  const before = await legalTexts(db, draft.document, current.version);
  const keys = [...new Set([...Object.keys(current.facts), ...Object.keys(draft.facts)])] as FactKey[];
  return {
    from: current.version,
    texts: draft.texts.map(({ locale, title, inShort, markdown }) => {
      const old = before.find((t) => t.locale === locale) ?? { title: "", inShort: [], markdown: "" };
      return {
        locale,
        title: old.title === title ? null : { from: old.title, to: title },
        inShort: old.inShort.join("\n") === inShort.join("\n") ? null : { from: old.inShort, to: inShort },
        sections: compareTexts(old.markdown, fillFacts(markdown, draft.facts, locale)).filter((s) => s.change !== "same" || s.renumberedFrom !== null),
      };
    }),
    facts: keys.flatMap((key) => (current.facts[key] === draft.facts[key] ? [] : [{ key, from: current.facts[key], to: draft.facts[key] }])),
  };
}
