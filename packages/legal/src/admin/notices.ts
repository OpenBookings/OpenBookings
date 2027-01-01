import type { Queryable } from "@openbookings/db";
import type { ChangeType, LegalDocument } from "../types";

/** The mail service forgets a key after 24 hours; after that, sending again could send twice. */
const KEY_HOURS = 23;
/** Both privacy texts: email logs, 90 days. */
export const LEGAL_NOTICE_ADDRESS_DAYS = 90;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** This many failures in a row: the mail service is down, the next run tries again. */
const GIVE_UP = 5;

/** The mail service won't take this email: trying again changes nothing. */
export class NoticeRefusedError extends Error {}

export type NoticeVersion = { document: LegalDocument; version: string; summary: string | null; title: string; markdown: string };

export type Notice = {
  /** The idempotency key: one email per notice, however often it is sent. */
  id: string;
  email: string;
  event: "announced" | "postponed" | "withdrawn";
  changeType: ChangeType;
  explanation: string | null;
  effectiveAt: Date;
  /** The versions this person is told about, in English. */
  versions: NoticeVersion[];
};

type EventRow = NoticeVersion & Pick<Notice, "event" | "changeType" | "explanation" | "effectiveAt">;

async function eventVersions(db: Queryable, eventId: string): Promise<EventRow[]> {
  const { rows } = await db.query(
    `SELECT e.event, e.change_type AS "changeType", e.explanation, e.effective_at AS "effectiveAt",
            e.document, e.version, e.summary, t.title, t.markdown
       FROM legal_event_versions e
       JOIN legal_published_texts t ON t.document = e.document AND t.version = e.version AND t.is_authoritative
      WHERE e.event_id = $1 ORDER BY e.document`,
    [eventId],
  );
  return rows as EventRow[];
}

/**
 * Takes a notice up, and writes down when it was first tried: from then on its
 * key counts down. Not when it is overtaken: by a newer event of its release,
 * which says everything itself, or by the deletion of the account. And nobody
 * hears that something is off when they never heard it was on, from us or
 * while signing up. Once an address is cleared we can't tell who that was: then
 * everyone it is for hears it.
 */
const TAKE = `
  UPDATE legal_notices n SET attempted_at = COALESCE(n.attempted_at, now())
    FROM legal_events e
   WHERE n.id = $1 AND n.status = 'queued' AND e.id = n.event_id
     AND EXISTS (SELECT 1 FROM "user" u WHERE u.id = n.user_id AND u.deleted_at IS NULL)
     AND NOT EXISTS (SELECT 1 FROM legal_events newer WHERE newer.release_id = e.release_id AND newer.created_at > e.created_at)
     AND (e.event <> 'withdrawn' OR EXISTS (
           SELECT 1 FROM legal_notices earlier JOIN legal_events ee ON ee.id = earlier.event_id
            WHERE ee.release_id = e.release_id AND earlier.id <> n.id AND earlier.attempted_at IS NOT NULL
              AND (earlier.email = n.email OR earlier.user_id = n.user_id OR earlier.email IS NULL))
          OR EXISTS (
           SELECT 1 FROM legal_event_versions v JOIN legal_accepted_ahead a ON a.doc_id = v.document || '@' || v.version
            WHERE v.event_id = e.id AND a.user_id = n.user_id))
  RETURNING n.event_id AS "eventId", n.email, n.documents`;

/**
 * Sends the queued notices. `send` has to use the notice's id as idempotency
 * key: a run that dies between sending and writing that down sends the notice
 * again, and the mail service drops the second one. Two runs at the same time
 * are safe for the same reason; news about the same release waits a run (below).
 * Not in a transaction.
 */
export async function sendNotices(
  db: Queryable,
  send: (notice: Notice) => Promise<string | null>,
  { ms = 4 * 60_000, now = Date.now }: { ms?: number; now?: () => number } = {},
): Promise<{ sent: number; failed: number; waiting: number }> {
  const start = now();
  const expired = await db.query(
    `UPDATE legal_notices SET status = 'failed', failed_at = now()
      WHERE status = 'queued' AND attempted_at < now() - make_interval(hours => $1) RETURNING id`,
    [KEY_HOURS],
  );
  const events = new Map<string, EventRow[]>();
  let sent = 0;
  let refused = 0;
  let inARow = 0;

  // What failed before goes last, so it can't hold up the others.
  // News waits for the next run while another may still be sending what it replaces: it has to arrive last.
  const { rows: queued } = await db.query(
    `SELECT n.id FROM legal_notices n JOIN legal_events e ON e.id = n.event_id
      WHERE n.status = 'queued' AND NOT EXISTS (
            SELECT 1 FROM legal_notices earlier JOIN legal_events ee ON ee.id = earlier.event_id
             WHERE ee.release_id = e.release_id AND ee.created_at < e.created_at AND earlier.email = n.email
               AND earlier.status = 'queued' AND earlier.attempted_at IS NOT NULL)
      ORDER BY n.attempted_at NULLS FIRST, n.id`,
  );
  for (const { id } of queued as { id: string }[]) {
    if (now() - start > ms || inARow >= GIVE_UP) break;
    const { rows } = await db.query(TAKE, [id]);
    const notice = rows[0] as { eventId: string; email: string; documents: LegalDocument[] } | undefined;
    if (!notice) {
      // Never tried: nobody was told, so the address has no use. The others lose it after 90 days.
      await db.query(
        `UPDATE legal_notices SET status = 'skipped', email = CASE WHEN attempted_at IS NOT NULL THEN email END, user_id = CASE WHEN attempted_at IS NOT NULL THEN user_id END
          WHERE id = $1 AND status = 'queued'`,
        [id],
      );
      continue;
    }
    const { eventId, email, documents } = notice;
    if (!events.has(eventId)) events.set(eventId, await eventVersions(db, eventId));
    const versions = events.get(eventId)!;
    const { event, changeType, explanation, effectiveAt } = versions[0]!;
    try {
      const messageId = await send({ id, email, event, changeType, explanation, effectiveAt, versions: versions.filter((v) => documents.includes(v.document)) });
      // The mail service can be quicker: then the status says more than "sent". Skipped: by another run, meanwhile.
      await db.query(
        `UPDATE legal_notices SET status = CASE WHEN status IN ('queued', 'skipped') THEN 'sent' ELSE status END, sent_at = now(), message_id = COALESCE($2, message_id) WHERE id = $1`,
        [id, messageId],
      );
      sent++;
      inARow = 0;
    } catch (error) {
      console.error("[legal-notices] not sent", { notice: id }, error instanceof Error ? error.message : error);
      if (error instanceof NoticeRefusedError) {
        await db.query("UPDATE legal_notices SET status = 'failed', failed_at = now() WHERE id = $1", [id]);
        refused++;
      } else inARow++;
    }
  }
  const waiting = await db.query("SELECT count(*)::int AS n FROM legal_notices WHERE status = 'queued'");
  return { sent, failed: expired.rows.length + refused, waiting: (waiting.rows[0] as { n: number }).n };
}

/** What the mail service says happened to an email. Does nothing for an email that is no notice. */
export async function recordDelivery(
  db: Queryable,
  { noticeId, messageId, outcome }: { noticeId: string | undefined; messageId: string; outcome: "delivered" | "failed" },
): Promise<void> {
  // A late bounce comes after "delivered", and without the notice's id. Never the other way round.
  await db.query(
    `UPDATE legal_notices SET status = $3::text, message_id = $2,
            delivered_at = CASE WHEN $3::text = 'delivered' THEN now() ELSE delivered_at END,
            failed_at = CASE WHEN $3::text = 'failed' THEN now() ELSE failed_at END
      WHERE (id = $1::uuid OR message_id = $2) AND status <> 'failed'`,
    [noticeId && UUID.test(noticeId) ? noticeId : null, messageId, outcome],
  );
}

/** Takes the address and account out of old notices. That someone was told, for which hotels and when, stays. */
export async function clearNoticeAddresses(db: Queryable): Promise<number> {
  const { rows } = await db.query(
    `UPDATE legal_notices SET email = NULL, user_id = NULL
      WHERE email IS NOT NULL AND COALESCE(sent_at, attempted_at) < now() - make_interval(days => $1) RETURNING id`,
    [LEGAL_NOTICE_ADDRESS_DAYS],
  );
  return rows.length;
}
