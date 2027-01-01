import type { Queryable } from "@openbookings/db";
import type { ChangeType, LegalDocument } from "../types";

/** The mail service forgets a key after 24 hours; after that, sending again could send twice. */
const KEY_HOURS = 23;
/** Both privacy texts: email logs, 90 days. */
export const LEGAL_NOTICE_ADDRESS_DAYS = 90;
const BATCH = 50;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** This many failures in a row: the mail service is down, the next run tries again. */
const GIVE_UP = 5;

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
 * Sends the queued notices. `send` has to use the notice's id as idempotency
 * key: a run that dies between sending and writing that down sends the notice
 * again, and the mail service drops the second one. Two runs at the same time
 * are safe for the same reason. Not in a transaction.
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
  let inARow = 0;
  let last = "00000000-0000-0000-0000-000000000000";

  run: while (true) {
    const { rows } = await db.query(
      `SELECT id, event_id AS "eventId", email, documents FROM legal_notices WHERE status = 'queued' AND id > $1 ORDER BY id LIMIT ${BATCH}`,
      [last],
    );
    if (rows.length === 0) break;
    for (const { id, eventId, email, documents } of rows as { id: string; eventId: string; email: string; documents: LegalDocument[] }[]) {
      if (now() - start > ms || inARow >= GIVE_UP) break run;
      last = id;
      if (!events.has(eventId)) events.set(eventId, await eventVersions(db, eventId));
      const versions = events.get(eventId)!;
      const { event, changeType, explanation, effectiveAt } = versions[0]!;
      // Written down first: from here on its key counts down.
      await db.query("UPDATE legal_notices SET attempted_at = COALESCE(attempted_at, now()) WHERE id = $1", [id]);
      try {
        const messageId = await send({ id, email, event, changeType, explanation, effectiveAt, versions: versions.filter((v) => documents.includes(v.document)) });
        // The mail service can be quicker: then the status says more than "sent".
        await db.query(
          `UPDATE legal_notices SET status = CASE status WHEN 'queued' THEN 'sent' ELSE status END, sent_at = now(), message_id = COALESCE($2, message_id) WHERE id = $1`,
          [id, messageId],
        );
        sent++;
        inARow = 0;
      } catch (error) {
        inARow++;
        console.error("[legal-notices] not sent", { notice: id }, error instanceof Error ? error.message : error);
      }
    }
  }
  const waiting = await db.query("SELECT count(*)::int AS n FROM legal_notices WHERE status = 'queued'");
  return { sent, failed: expired.rows.length, waiting: (waiting.rows[0] as { n: number }).n };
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

/** Takes the address and account out of old notices. That someone was told, and when, stays. */
export async function clearNoticeAddresses(db: Queryable): Promise<number> {
  const { rows } = await db.query(
    `UPDATE legal_notices SET email = NULL, user_id = NULL
      WHERE email IS NOT NULL AND COALESCE(sent_at, attempted_at) < now() - make_interval(days => $1) RETURNING id`,
    [LEGAL_NOTICE_ADDRESS_DAYS],
  );
  return rows.length;
}
