import { deadlineMaySql, decideItem, markEscalated, moderationVersionSql, restoreItem, type ModerationItem } from "@openbookings/db/reviews";
import {
  ILLEGAL_CONTENT,
  isReportReason,
  isReviewRuleId,
  MODERATION_DEADLINE_HOURS,
  type ReportReason,
  projectedCheckOutAt,
  reviewWindow,
  type ReviewRuleId,
} from "@openbookings/pricing";
import { sendModerationDecision, sendReportOutcomes, sendRestoredNotice, type ReviewSendDeps } from "@openbookings/mailing/review-send";
import { AdminReadOnlyError } from "./db";
import { KEEP_REASON_MAX } from "./moderation-view";
import type { Queryable } from "./staff";

/**
 * The review moderation queue (/reviews): reviews and replies the check held,
 * the ones people reported, the ones the 72-hour deadline published with
 * parts masked, and what was decided. Keep and Remove go through decideItem
 * (@openbookings/db/reviews), which never decides one item twice.
 *
 * The score is shown, small, and is never part of the decision.
 *
 * Loaders take the read connection; keepItem and removeItem are given the
 * write one by the server actions (./moderation-actions.ts).
 */

export type ModerationTab = "held" | "reported" | "deadline" | "decided";
export const MODERATION_TABS: readonly ModerationTab[] = ["held", "reported", "deadline", "decided"];
export const isModerationTab = (v: unknown): v is ModerationTab =>
  typeof v === "string" && (MODERATION_TABS as readonly string[]).includes(v);

export type QueueReport = {
  id: string;
  reporterKind: "host" | "public";
  /** A review rule, or illegal content (then `note` is the reporter's explanation). */
  reason: ReportReason;
  note: string | null;
  /** The reporter confirmed it is accurate and complete (false on reports from before 0068). */
  goodFaith: boolean;
  /** The public page it was on when reported. */
  pageUrl: string | null;
  /** The name the reporter gave, if any. */
  name: string | null;
  /** A public reporter left an email for the outcome (the address itself isn't loaded). */
  emailLeft: boolean;
  status: "open" | "upheld" | "dismissed";
  createdAt: Date;
};

export type QueueRow = {
  kind: ModerationItem["kind"];
  id: string;
  /** A reply's author: the property, or the guest answering it. Null for a review. */
  replyAuthor: "host" | "guest" | null;
  /** What decideItem compares, so a decision is on the words as loaded. */
  version: string;
  propertyId: string;
  propertyName: string;
  bookingId: string;
  /** The review's author (a reply's review): the snapshot the page shows. */
  authorName: string;
  authorCountry: string | null;
  /** First day of the stay's month, YYYY-MM-DD. */
  stayMonth: string;
  /** The review's score, for reviews only. Never part of the decision. */
  score: number | null;
  /** The text as written (null once purged, or for a score-only review). */
  body: string | null;
  /** The 12-month purge deleted the original text (text_purged_at). */
  textPurged: boolean;
  /** The text as the deadline published it, parts masked. */
  maskedBody: string | null;
  fragments: string[];
  rules: ReviewRuleId[];
  /** Reasons the check before 0061 held it for, which aren't rules. */
  otherReasons: string[];
  checkSource: "regex" | "mistral" | "unchecked" | null;
  status: "pending" | "published" | "removed";
  /** When the words were written: a host's edit or a guest's rewrite restarts it. */
  writtenAt: Date;
  /** When a held item publishes masked: writtenAt + MODERATION_DEADLINE_HOURS. */
  deadline: Date;
  /**
   * Whether the deadline job may publish it (deadlineMaySql). When not, it
   * waits for a person: e.g. the flagged words couldn't be pinpointed.
   */
  deadlineMay: boolean;
  publishedAt: Date | null;
  publishedByDeadline: boolean;
  /** A reply's review: whether it is on the page. */
  reviewStatus: string | null;
  /** Whether the author still has an account to email. */
  authorReachable: boolean;
  /**
   * A review only: until when its guest could write it once more after a
   * removal. Null when they couldn't (the rewrite was used, or the window closed).
   */
  rewriteUntil: Date | null;
  rewriteUsed: boolean;
  /** Open reports; on a decided item, the ones its decision closed too. */
  reports: QueueReport[];
  /** When staff told the police about it (RUNBOOK.md); null when nobody has. */
  escalatedAt: Date | null;
  /** Kept, with an open report: it can be decided once more. */
  reopened: boolean;
  decision: {
    decision: "kept" | "removed";
    rules: ReviewRuleId[];
    /** Removed as illegal under applicable law (the note says why). */
    illegal: boolean;
    /** What brought it up: a report or the check. Null before 0068. */
    trigger: "check" | "report" | null;
    note: string | null;
    decidedAt: Date;
    /** The moderator's email, or their id when it isn't known. */
    decidedBy: string | null;
    /** A Keep that put a removed item back after an objection (restoreItem). */
    restoredAt: Date | null;
  } | null;
};

const HOUR = 3_600_000;
/** The decided tab shows the most recent ones. */
const DECIDED_LIMIT = 100;
/** No tab lists more; the held count in the header says when there are more. */
const QUEUE_LIMIT = 300;

/** Every review and reply still there to moderate or to show as decided: not deleted, nor a reply on a deleted review. */
const ITEMS = `
  SELECT 'review'::text AS kind, rv.id, NULL::text AS reply_author, ${moderationVersionSql("review", "rv")} AS version,
         rv.property_id, rv.booking_id, rv.author_name, rv.author_country, rv.stay_month::text AS stay_month,
         rv.score, rv.body, rv.masked_body, rv.flagged_fragments, rv.flagged_reason, rv.check_source, rv.status,
         rv.created_at AS written_at, rv.published_at, rv.published_by_deadline, NULL::text AS review_status,
         rv.guest_user_id IS NOT NULL AS author_reachable, rv.rewrite_used,
         rv.decision, rv.decision_rules, rv.decision_illegal, rv.decision_trigger, rv.decision_note, rv.decided_by, rv.decided_at,
         rv.text_purged_at, rv.restored_at, rv.escalated_at, ${deadlineMaySql("rv")} AS deadline_may
    FROM reviews rv
   WHERE rv.status IN ('pending', 'published', 'removed')
  UNION ALL
  SELECT 'reply'::text, rr.id, rr.author_role, ${moderationVersionSql("reply", "rr")},
         rv.property_id, rv.booking_id, rv.author_name, rv.author_country, rv.stay_month::text,
         NULL::smallint, rr.body, rr.masked_body, rr.flagged_fragments, rr.flagged_reason, rr.check_source, rr.status,
         COALESCE(rr.edited_at, rr.created_at), rr.published_at, rr.published_by_deadline, rv.status,
         rr.author_user_id IS NOT NULL, false,
         rr.decision, rr.decision_rules, rr.decision_illegal, rr.decision_trigger, rr.decision_note, rr.decided_by, rr.decided_at,
         rr.text_purged_at, rr.restored_at, rr.escalated_at, ${deadlineMaySql("rr")}
    FROM review_replies rr
    JOIN reviews rv ON rv.id = rr.review_id
   WHERE rr.status IN ('pending', 'published', 'removed') AND rv.status <> 'deleted'`;

/** The item's reports: `i` is the item's alias. */
const reportsOf = (i: string) => `
  (rp.reply_id = ${i}.id OR (${i}.kind = 'review' AND rp.review_id = ${i}.id AND rp.reply_id IS NULL))`;
const OPEN_REPORT = (i: string) => `EXISTS (SELECT 1 FROM review_reports rp WHERE rp.status = 'open' AND ${reportsOf(i)})`;
/** Nobody decided it, or it was kept and has an open report: decideItem decides it (again). */
const OPEN_TO_DECIDE = (i: string) => `(${i}.decided_at IS NULL OR ${OPEN_REPORT(i)})`;

const TAB: Record<ModerationTab, { where: string; order: string; limit: number }> = {
  held: { where: `i.status = 'pending' AND i.decided_at IS NULL`, order: `i.written_at, i.id`, limit: QUEUE_LIMIT },
  reported: {
    where: `${OPEN_TO_DECIDE("i")} AND i.status IN ('pending', 'published') AND ${OPEN_REPORT("i")}`,
    order: `(SELECT min(rp.created_at) FROM review_reports rp WHERE rp.status = 'open' AND ${reportsOf("i")}), i.id`,
    limit: QUEUE_LIMIT,
  },
  // Not once the purge left only the masked text: there are no original words left to decide on.
  deadline: {
    where: `i.status = 'published' AND i.published_by_deadline AND i.decided_at IS NULL AND i.text_purged_at IS NULL`,
    order: `i.published_at, i.id`,
    limit: QUEUE_LIMIT,
  },
  decided: { where: `i.decided_at IS NOT NULL`, order: `i.decided_at DESC, i.id`, limit: DECIDED_LIMIT },
};

type Row = {
  kind: "review" | "reply";
  id: string;
  reply_author: "host" | "guest" | null;
  version: string;
  property_id: string;
  property_name: string;
  booking_id: string;
  author_name: string;
  author_country: string | null;
  stay_month: string;
  score: number | null;
  body: string | null;
  masked_body: string | null;
  flagged_fragments: unknown;
  flagged_reason: string | null;
  check_source: QueueRow["checkSource"];
  status: QueueRow["status"];
  written_at: Date;
  published_at: Date | null;
  published_by_deadline: boolean;
  review_status: string | null;
  author_reachable: boolean;
  rewrite_used: boolean;
  decision: "kept" | "removed" | null;
  decision_rules: string[] | null;
  decision_illegal: boolean;
  decision_trigger: "check" | "report" | null;
  decision_note: string | null;
  decided_by: string | null;
  decided_by_email: string | null;
  decided_at: Date | null;
  text_purged_at: Date | null;
  restored_at: Date | null;
  escalated_at: Date | null;
  deadline_may: boolean;
  check_out_date: string;
  check_out_time: string | null;
  timezone: string;
  reports: Array<{
    id: string;
    reporter_kind: "host" | "public";
    reason_kind: "rule" | "illegal";
    rule: string | null;
    note: string | null;
    good_faith: boolean;
    page_url: string | null;
    reporter_name: string | null;
    email_left: boolean;
    status: QueueReport["status"];
    created_at: string;
  }> | null;
};

/**
 * Kept, still published, with an open report: a person may decide it once
 * more. A stray open report on a removed item (or one nobody decided) never
 * makes it "Kept · reported again".
 */
export function isReopened(item: { decision: Row["decision"]; status: string }, reports: ReadonlyArray<{ status: QueueReport["status"] }>): boolean {
  return item.decision === "kept" && item.status === "published" && reports.some((p) => p.status === "open");
}

const rulesOf = (ids: readonly string[]) => [...new Set(ids.filter(isReviewRuleId))];

function toRow(r: Row, now: Date): QueueRow {
  const reasons = (r.flagged_reason ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const fragments = Array.isArray(r.flagged_fragments) ? r.flagged_fragments.filter((f): f is string => typeof f === "string" && f !== "") : [];
  const reasonOf = (p: NonNullable<Row["reports"]>[number]) => (p.reason_kind === "illegal" ? ILLEGAL_CONTENT : p.rule);
  const reports: QueueReport[] = (r.reports ?? [])
    .filter((p) => isReportReason(reasonOf(p)))
    .map((p) => ({
      id: p.id,
      reporterKind: p.reporter_kind,
      reason: reasonOf(p) as ReportReason,
      note: p.note,
      goodFaith: p.good_faith === true,
      pageUrl: p.page_url,
      name: p.reporter_name,
      emailLeft: p.email_left,
      status: p.status,
      createdAt: new Date(p.created_at),
    }));
  const closesAt =
    r.kind === "review"
      ? reviewWindow(projectedCheckOutAt({ checkOutDate: r.check_out_date, checkOutTime: r.check_out_time, timeZone: r.timezone })).closesAt
      : null;
  return {
    kind: r.kind,
    id: r.id,
    replyAuthor: r.reply_author,
    version: r.version,
    propertyId: r.property_id,
    propertyName: r.property_name,
    bookingId: r.booking_id,
    authorName: r.author_name,
    authorCountry: r.author_country?.trim().toUpperCase() || null,
    stayMonth: r.stay_month,
    score: r.score,
    body: r.body,
    textPurged: r.text_purged_at !== null,
    maskedBody: r.masked_body,
    fragments,
    rules: rulesOf(reasons),
    otherReasons: reasons.filter((s) => !isReviewRuleId(s)),
    checkSource: r.check_source,
    status: r.status,
    writtenAt: r.written_at,
    deadline: new Date(r.written_at.getTime() + MODERATION_DEADLINE_HOURS * HOUR),
    deadlineMay: r.deadline_may,
    publishedAt: r.published_at,
    publishedByDeadline: r.published_by_deadline,
    reviewStatus: r.review_status,
    authorReachable: r.author_reachable,
    rewriteUntil: closesAt && !r.rewrite_used && closesAt > now ? closesAt : null,
    rewriteUsed: r.rewrite_used,
    reports,
    escalatedAt: r.escalated_at,
    reopened: isReopened(r, reports),
    decision:
      r.decision && r.decided_at
        ? {
            decision: r.decision,
            rules: rulesOf(r.decision_rules ?? []),
            illegal: r.decision_illegal === true,
            trigger: r.decision_trigger,
            note: r.decision_note,
            decidedAt: r.decided_at,
            decidedBy: r.decided_by_email ?? r.decided_by,
            restoredAt: r.restored_at,
          }
        : null,
  };
}

/** One tab of the queue. Held items oldest first: the nearest deadline on top. */
export async function loadModerationQueue(db: Queryable, tab: ModerationTab, now: Date = new Date()): Promise<QueueRow[]> {
  const t = TAB[tab];
  const { rows } = await db.query(
    `SELECT i.*, p.name AS property_name, b.check_out_date::text AS check_out_date,
            to_char(p.check_out_time, 'HH24:MI') AS check_out_time, p.timezone,
            u.email AS decided_by_email,
            (SELECT json_agg(json_build_object(
                      'id', rp.id, 'reporter_kind', rp.reporter_kind, 'reason_kind', rp.reason_kind, 'rule', rp.rule, 'note', rp.note,
                      'good_faith', rp.good_faith, 'page_url', rp.page_url, 'reporter_name', rp.reporter_name,
                      'email_left', rp.reporter_email IS NOT NULL, 'status', rp.status, 'created_at', rp.created_at)
                    ORDER BY rp.created_at)
               FROM review_reports rp
              WHERE ${reportsOf("i")}
                AND (rp.status = 'open' OR (i.decided_at IS NOT NULL AND rp.decided_at = i.decided_at))) AS reports
       FROM (${ITEMS}) i
       JOIN properties p ON p.id = i.property_id
       JOIN bookings b ON b.id = i.booking_id
       LEFT JOIN "user" u ON u.id = i.decided_by
      WHERE ${t.where}
      ORDER BY ${t.order}
      LIMIT ${t.limit}`,
  );
  return (rows as Row[]).map((r) => toRow(r, now));
}

/** How many items wait in each tab that needs a person. */
export async function loadModerationCounts(db: Queryable): Promise<Record<Exclude<ModerationTab, "decided">, number>> {
  const { rows } = await db.query(
    `SELECT count(*) FILTER (WHERE ${TAB.held.where})::int AS held,
            count(*) FILTER (WHERE ${TAB.reported.where})::int AS reported,
            count(*) FILTER (WHERE ${TAB.deadline.where})::int AS deadline
       FROM (${ITEMS}) i
      WHERE ${OPEN_TO_DECIDE("i")}`,
  );
  const r = rows[0] as { held: number; reported: number; deadline: number };
  return { held: r.held, reported: r.reported, deadline: r.deadline };
}

// ── Decisions ────────────────────────────────────────────────────────────────

/** What the moderator reads when a decision didn't go through. */
export const DECISION_ERRORS = {
  already_decided: "Already decided",
  changed: "This item changed since you opened it. Reload.",
  not_found: "This item can't be decided any more: its author deleted it, or it isn't held or published.",
  rules_required: "Pick at least one rule, or Illegal content.",
  note_required: "Illegal content needs a note to the author: which law, and why it applies.",
} as const;

/** A refusal from the item's state (DECISION_ERRORS), or the console's own (read-only). */
export type DecisionResult = { ok: true } | { ok: false; error: string };

export type DecisionDeps = {
  /** One transaction on the write connection: decideItem is two statements. */
  transaction: <T>(fn: (tx: Queryable) => Promise<T>) => Promise<T>;
  /** For the emails, sent after the commit. */
  mail: ReviewSendDeps;
  /** Drops the property's cached public reviews, so the page shows the decision now. */
  purgeReviews: (propertyId: string) => Promise<void>;
  /** Told about every email or purge that failed: none of them fails the decision. */
  report: (error: unknown, context: string) => void;
  now: Date;
};

export type DecisionInput = {
  item: ModerationItem;
  /** The item's version as the queue loaded it (QueueRow.version). */
  version: string;
  /** The moderator's user id. */
  decidedBy: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A well-formed item from the browser, or null. */
export function parseItem(item: unknown): ModerationItem | null {
  if (typeof item !== "object" || item === null) return null;
  const { kind, id } = item as { kind?: unknown; id?: unknown };
  if ((kind !== "review" && kind !== "reply") || typeof id !== "string" || !UUID.test(id)) return null;
  return { kind, id };
}

async function decide(
  deps: DecisionDeps,
  i: DecisionInput & { decision: "kept" | "removed"; rules: ReviewRuleId[]; illegal?: boolean; note: string | null },
  /** Run in the decision's transaction once it went through, e.g. the audit row. */
  andThen?: (tx: Queryable, reportsClosed: number) => Promise<unknown>,
): Promise<DecisionResult> {
  if (typeof i.version !== "string" || !/^\d+$/.test(i.version)) return { ok: false, error: DECISION_ERRORS.changed };
  const result = await deps.transaction(async (tx) => {
    const decided = await decideItem(tx, {
      item: i.item,
      decision: i.decision,
      rules: i.rules,
      illegal: i.illegal,
      note: i.note,
      decidedBy: i.decidedBy,
      now: deps.now,
      version: i.version,
    });
    if (decided.ok && andThen) await andThen(tx, decided.reportsClosed);
    return decided;
  });
  // A deleted item comes back not_found, so neither its author nor a reporter hears anything.
  if (!result.ok) return { ok: false, error: DECISION_ERRORS[result.error] };

  const report = (context: string) => (error: unknown) => deps.report(error, context);
  try {
    await deps.purgeReviews(result.propertyId);
  } catch (error) {
    report("purge")(error);
  }
  try {
    // Kept: the author hears nothing; it's as they wrote it.
    if (i.decision === "removed") await sendModerationDecision(i.item, "removed", { report: report("removal notice") }, deps.mail);
    await sendReportOutcomes(result.reportIds, i.decision === "removed", { ...deps.mail, report: report("report outcome") });
  } catch (error) {
    report("emails")(error);
  }
  return { ok: true };
}

/**
 * Keep: the words follow the rules. A held item publishes as written, a
 * deadline-masked one loses its mask, and open reports close as dismissed
 * (their reporters are told). The author gets no email.
 *
 * Not dangerous (no step-up), but recorded: an audit_log row
 * 'admin.review.keep' with the moderator's optional reason, written in the
 * decision's transaction, so there is never one without the other.
 */
export function keepItem(
  deps: DecisionDeps,
  i: DecisionInput & { actorEmail: string; reason?: unknown },
): Promise<DecisionResult> {
  const reason = keepReasonOf(i.reason);
  return decide(deps, { ...i, decision: "kept", rules: [], note: null }, (tx, reportsClosed) =>
    tx.query(`INSERT INTO audit_log (action, actor_user_id, reason, detail) VALUES ('admin.review.keep', $1, $2, $3::jsonb)`, [
      i.decidedBy,
      reason,
      JSON.stringify({
        target_type: i.item.kind === "review" ? "review" : "review_reply",
        target_id: i.item.id,
        actor_email: i.actorEmail,
        reports_closed: reportsClosed,
      }),
    ]),
  );
}

/**
 * A decision on a read-only console (no write connection) answers with the
 * message as a value, as the dangerous path does: Next hides a thrown
 * error's text from the browser in production.
 */
export async function readOnlyAsRefusal(run: () => Promise<DecisionResult>): Promise<DecisionResult> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AdminReadOnlyError) return { ok: false, error: error.message };
    throw error;
  }
}

/** A Keep's optional reason from the browser: trimmed, at most KEEP_REASON_MAX characters, null when empty. */
export function keepReasonOf(reason: unknown): string | null {
  return typeof reason === "string" ? reason.trim().slice(0, KEEP_REASON_MAX) || null : null;
}

/**
 * Remove: at least one rule it broke, or that it is illegal under applicable
 * law (then the note must say why: DSA art. 17(3)(d)), and an optional note
 * to the author otherwise, shown on their review page. The author gets a
 * short email with the statement of reasons, and open reports close as
 * upheld (their reporters are told).
 */
export function removeItem(
  deps: DecisionDeps,
  i: DecisionInput & { rules: string[]; illegal?: boolean; note: string | null },
): Promise<DecisionResult> {
  const removal = removalOf(i.rules, i.note, i.illegal);
  const refused = removalRefusal(removal);
  if (refused) return Promise.resolve({ ok: false, error: refused });
  return decide(deps, { ...i, decision: "removed", ...removal });
}

/** The longest note to the author a removal keeps. */
const NOTE_MAX = 1000;

/**
 * What a removal uses from the browser's input: the known rules, once each,
 * whether it was judged illegal, and the note trimmed to at most NOTE_MAX
 * characters (null when empty). The audit row records the same.
 */
export function removalOf(
  rules: unknown,
  note: unknown,
  illegal?: unknown,
): { rules: ReviewRuleId[]; illegal: boolean; note: string | null } {
  return {
    rules: rulesOf(Array.isArray(rules) ? rules.filter((r): r is string => typeof r === "string") : []),
    illegal: illegal === true,
    note: typeof note === "string" ? note.trim().slice(0, NOTE_MAX) || null : null,
  };
}

/** Why a removal can't go ahead as given, before any step-up is spent; null when it can. */
export function removalRefusal(r: ReturnType<typeof removalOf>): string | null {
  if (r.rules.length === 0 && !r.illegal) return DECISION_ERRORS.rules_required;
  if (r.illegal && !r.note) return DECISION_ERRORS.note_required;
  return null;
}

// ── Restore ──────────────────────────────────────────────────────────────────

export const RESTORE_ERRORS = {
  not_found: "This can't be restored: it isn't removed any more, its author deleted it, or its text was deleted after 12 months.",
  objection_required: "Write down the objection: what the author said, and why it changes the decision.",
} as const;

/** The shortest and longest objection a Restore keeps on its audit row. */
const OBJECTION_MIN = 5;
const OBJECTION_MAX = 2000;

/** The objection from the browser, trimmed and capped; null when too short. */
export function objectionOf(objection: unknown): string | null {
  if (typeof objection !== "string") return null;
  const text = objection.trim().slice(0, OBJECTION_MAX);
  return text.length >= OBJECTION_MIN ? text : null;
}

/**
 * Restore: a removed review or reply goes back on the page after its author
 * objected and a person agreed (restoreItem: published as written, the
 * decision a Keep). The property's cached reviews are dropped and the author
 * is told it is back. Republishing, rather than sending it back to the queue:
 * the person deciding the objection is the person a queue would send it to,
 * and a queued item that was already decided would neither publish at the
 * deadline nor wait in Held.
 */
export async function restoreRemovedItem(deps: DecisionDeps, i: { item: ModerationItem; decidedBy: string }): Promise<DecisionResult> {
  const result = await deps.transaction((tx) => restoreItem(tx, { item: i.item, decidedBy: i.decidedBy, now: deps.now }));
  if (!result.ok) return { ok: false, error: RESTORE_ERRORS.not_found };
  const report = (context: string) => (error: unknown) => deps.report(error, context);
  try {
    await deps.purgeReviews(result.propertyId);
  } catch (error) {
    report("purge")(error);
  }
  await sendRestoredNotice(i.item, { report: report("restored notice") }, deps.mail);
  return { ok: true };
}

// ── Escalated to the authorities (DSA art. 18) ───────────────────────────────

export const ESCALATION_ERRORS = {
  note_required: "Write down who you told and their reference, e.g. \"Politie, 0900-8844, ref. 2026123456\".",
  already: "Already recorded as escalated.",
} as const;

/** The longest escalation note the audit row keeps. */
const ESCALATION_NOTE_MAX = 500;

/**
 * Records that staff told the police about an item (RUNBOOK.md, "Threats to
 * life or safety"). Not dangerous, nothing public changes: escalated_at on
 * the item and an audit row 'admin.review.escalated' with the note (who was
 * told, when, their reference), in one transaction. Once per item.
 */
export async function escalateItem(
  deps: Pick<DecisionDeps, "transaction" | "now">,
  i: { item: ModerationItem; actorUserId: string; actorEmail: string; note: unknown },
): Promise<DecisionResult> {
  const note = typeof i.note === "string" ? i.note.trim().slice(0, ESCALATION_NOTE_MAX) : "";
  if (note.length < 5) return { ok: false, error: ESCALATION_ERRORS.note_required };
  return deps.transaction(async (tx) => {
    if (!(await markEscalated(tx, { item: i.item, now: deps.now }))) return { ok: false, error: ESCALATION_ERRORS.already };
    await tx.query(`INSERT INTO audit_log (action, actor_user_id, reason, detail) VALUES ('admin.review.escalated', $1, $2, $3::jsonb)`, [
      i.actorUserId,
      note,
      JSON.stringify({
        target_type: i.item.kind === "review" ? "review" : "review_reply",
        target_id: i.item.id,
        actor_email: i.actorEmail,
      }),
    ]);
    return { ok: true };
  });
}
