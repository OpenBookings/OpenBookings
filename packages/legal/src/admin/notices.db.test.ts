import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import type { Client } from "pg";
import { describeWithDb } from "@openbookings/db/testing";
import { beginLegalTest, emptyLegalTables, legalTestDb, midnight, publish } from "../testing";
import { clearNoticeAddresses, NoticeRefusedError, recordDelivery, sendNotices, type Notice } from "./notices";

describeWithDb("notices", () => {
  let db: Client;
  let eventId: string;
  let releaseId: string;
  beforeAll(async () => {
    db = await legalTestDb();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    await beginLegalTest(db);
    await emptyLegalTables(db);
    releaseId = await publish(db, await midnight(db, 40), [
      { document: "terms", version: "t2", summary: "New.", texts: [{ title: "Terms", markdown: "Text" }] },
      { document: "privacy", version: "p2", summary: "Other.", texts: [{ title: "Privacy", markdown: "Text" }] },
    ]);
    eventId = await event("announced");
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  async function event(name: string): Promise<string> {
    const { rows } = await db.query(
      `INSERT INTO legal_events (release_id, event, actor, reason, new_effective_at, created_at) VALUES ($1, $2, 'staff', 'test', $3, clock_timestamp()) RETURNING id`,
      [releaseId, name, name === "withdrawn" ? null : await midnight(db, 40)],
    );
    return rows[0].id;
  }
  const queue = async (n: number, about = eventId) => {
    await db.query(`INSERT INTO "user" (id, name, email, "emailVerified", "updatedAt", account_type) SELECT 't-' || i, 'T', 't0089-' || i || '@example.test', true, now(), 'private' FROM generate_series(1, $1) i ON CONFLICT DO NOTHING`, [n]);
    await db.query(`INSERT INTO legal_notices (event_id, email, user_id, organization_ids, documents) SELECT $1, 'p' || i || '@example.test', 't-' || i, '{o}', '{terms}' FROM generate_series(1, $2) i`, [about, n]);
  };
  const status = async () => (await db.query(`SELECT status, count(*)::int AS n FROM legal_notices GROUP BY 1 ORDER BY 1`)).rows.map((r) => `${r.status} ${r.n}`);
  const ids = async () => (await db.query(`SELECT id FROM legal_notices ORDER BY id`)).rows.map((r) => r.id as string);

  test("sends each once, with what it is about, in the documents it is for", async () => {
    await queue(3);
    const sent: Notice[] = [];
    const send = async (notice: Notice) => {
      sent.push(notice);
      return `m-${notice.id}`;
    };
    expect(await sendNotices(db, send)).toEqual({ sent: 3, failed: 0, waiting: 0 });
    expect(await sendNotices(db, send)).toEqual({ sent: 0, failed: 0, waiting: 0 });
    expect(new Set(sent.map((n) => n.email)).size).toBe(3);
    expect(sent[0]).toMatchObject({
      event: "announced",
      changeType: "material",
      explanation: null,
      effectiveAt: new Date(await midnight(db, 40)),
      versions: [{ document: "terms", version: "t2", summary: "New.", title: "Terms", markdown: "Text" }],
    });
    expect(await status()).toEqual(["sent 3"]);
  });

  test("a job that dies after sending sends the same notice again under the same key, and the mail service drops it", async () => {
    await queue(3);
    // Lettermint: the same key within 24 hours gives the first answer, and sends nothing.
    const delivered = new Map<string, string>();
    let dies = true;
    const send = async ({ id, email }: Notice) => {
      if (!delivered.has(id)) delivered.set(id, email);
      if (dies && delivered.size === 2) throw new Error("killed");
      return `m-${id}`;
    };
    expect(await sendNotices(db, send)).toMatchObject({ waiting: 1 });
    dies = false;
    expect(await sendNotices(db, send)).toMatchObject({ sent: 1, waiting: 0 });
    expect([...delivered.values()].sort()).toEqual(["p1@example.test", "p2@example.test", "p3@example.test"]);
    expect(await status()).toEqual(["sent 3"]);
  });

  test("a mail service that is down is left alone until the next run", async () => {
    await queue(20);
    let tries = 0;
    const send = async () => {
      tries++;
      throw new Error("down");
    };
    expect(await sendNotices(db, send)).toEqual({ sent: 0, failed: 0, waiting: 20 });
    expect(tries).toBe(5);
  });

  test("nobody reads an announcement after the news that replaced it", async () => {
    await queue(2);
    const read: string[] = [];
    let reached = false;
    const send = async ({ email, event }: Notice) => {
      if (reached) throw new Error("down");
      reached = event === "announced";
      read.push(`${email[1]} ${event}`);
      return null;
    };
    await sendNotices(db, send);
    const [first] = read[0]!.split(" ");
    reached = false;
    const moved = await event("postponed");
    await queue(2, moved);
    await sendNotices(db, send);
    // Whose announcement failed hears it a run later: that one could still be on its way.
    await sendNotices(db, send);
    expect(read.slice(1).sort()).toEqual(["1 postponed", "2 postponed"]);
    expect(await status()).toEqual(["sent 3", "skipped 1"]);
    expect(first).toBeString();
  });

  test("two runs at the same time: the news waits while the announcement it replaces is being sent", async () => {
    await queue(1);
    const read: string[] = [];
    const send = async ({ event }: Notice) => (read.push(event), "m");
    await sendNotices(db, async (notice) => {
      // The other run, while this email is on its way.
      await queue(1, await event("postponed"));
      await sendNotices(db, send);
      return send(notice);
    });
    expect(read).toEqual(["announced"]);
    await sendNotices(db, send);
    expect(read).toEqual(["announced", "postponed"]);
    expect(await status()).toEqual(["sent 2"]);
  });

  test("a withdrawal doesn't tell people about a change they never heard of", async () => {
    await queue(2);
    const [heard] = await ids();
    await db.query(`UPDATE legal_notices SET attempted_at = now(), status = 'sent' WHERE id = $1`, [heard]);
    await queue(2, await event("withdrawn"));
    const read: Notice[] = [];
    await sendNotices(db, async (n) => (read.push(n), "m"));
    expect(read.map((n) => n.event)).toEqual(["withdrawn"]);
    expect(await status()).toEqual(["sent 2", "skipped 2"]);
  });

  test("a withdrawal finds who heard of it after their address was cleared, or changed", async () => {
    await queue(1);
    await sendNotices(db, async () => "m");
    await db.query("UPDATE legal_notices SET email = 'old@example.test'");
    await queue(1, await event("withdrawn"));
    const read: string[] = [];
    const send = async ({ event }: Notice) => (read.push(event), "m");
    await sendNotices(db, send);
    expect(read).toEqual(["withdrawn"]);

    await db.query("DELETE FROM legal_notices WHERE event_id <> $1", [eventId]);
    await db.query("UPDATE legal_notices SET sent_at = now() - interval '91 days'");
    expect(await clearNoticeAddresses(db)).toBe(1);
    await queue(1, await event("withdrawn"));
    await sendNotices(db, send);
    expect(read).toEqual(["withdrawn", "withdrawn"]);
  });

  test("who accepted the change while signing up heard of it there", async () => {
    const withdrawn = await event("withdrawn");
    await queue(3, withdrawn);
    await db.query(`INSERT INTO host_onboarding (user_id, completed_steps, step_data) VALUES ('t-1', '{}', '{"legal-n-boring":{"upcomingAgreements":{"terms@t2":{}}}}')`);
    await db.query(`INSERT INTO organization (id, name, slug, "createdAt") VALUES ('t0090', 'T', 't0090', now())`);
    await db.query(
      `INSERT INTO org_consent (organization_id, doc_id, signed_by_user_id, signer_full_name, signer_role_title, signed_at, acceptance_kind) VALUES ('t0090', 'terms@t2', 't-2', 'T', 'T', now(), 'upcoming')`,
    );
    const read: Notice[] = [];
    await sendNotices(db, async (n) => (read.push(n), "m"));
    expect(read.map((n) => n.email).sort()).toEqual(["p1@example.test", "p2@example.test"]);
  });

  test("an account deleted in the meantime gets nothing", async () => {
    await queue(2);
    await db.query(`UPDATE "user" SET deleted_at = now() WHERE id = 't-1'`);
    const read: string[] = [];
    await sendNotices(db, async (n) => (read.push(n.email), "m"));
    expect(read).toEqual(["p2@example.test"]);
  });

  test("refused addresses fail at once and don't hold up the others", async () => {
    await queue(20);
    const bad = new Set((await ids()).slice(0, 12));
    const send = async ({ id }: Notice) => {
      if (bad.has(id)) throw new NoticeRefusedError("no such address");
      return `m-${id}`;
    };
    expect(await sendNotices(db, send)).toEqual({ sent: 8, failed: 12, waiting: 0 });
  });

  test("what failed before waits behind what wasn't tried yet", async () => {
    await queue(8);
    await db.query(`UPDATE legal_notices SET attempted_at = now() WHERE id = ANY($1)`, [(await ids()).slice(0, 6)]);
    const stuck = new Set((await ids()).slice(0, 6));
    expect(await sendNotices(db, async ({ id }) => (stuck.has(id) ? Promise.reject(new Error("no")) : "m"))).toMatchObject({ sent: 2, waiting: 6 });
  });

  test("what didn't go out before its key runs out is failed, not sent twice", async () => {
    await queue(2);
    const [old] = await ids();
    await db.query(`UPDATE legal_notices SET attempted_at = now() - interval '23 hours 1 minute' WHERE id = $1`, [old]);
    const sent: string[] = [];
    const result = await sendNotices(db, async (n) => {
      sent.push(n.id);
      return "m";
    });
    expect(result).toEqual({ sent: 1, failed: 1, waiting: 0 });
    expect(sent).not.toContain(old);
    expect(await status()).toEqual(["failed 1", "sent 1"]);
  });

  test("stops when its time is up, and goes on next time", async () => {
    await queue(3);
    let now = 0;
    const clock = () => (now += 1000);
    expect(await sendNotices(db, async () => "m", { ms: 1500, now: clock })).toMatchObject({ waiting: 2 });
  });

  test("keeps what the mail service says about it, also when that comes before we wrote down that it was sent", async () => {
    await queue(4);
    const [a, b, c, d] = await ids();
    await sendNotices(db, async ({ id }) => {
      if (id === a) await recordDelivery(db, { noticeId: id, messageId: "m-a", outcome: "delivered" });
      return `m-${id}`;
    });
    await recordDelivery(db, { noticeId: b, messageId: `m-${b}`, outcome: "failed" });
    await recordDelivery(db, { noticeId: undefined, messageId: `m-${c}`, outcome: "failed" });
    await recordDelivery(db, { noticeId: d, messageId: `m-${d}`, outcome: "delivered" });
    await recordDelivery(db, { noticeId: d, messageId: `m-${d}`, outcome: "failed" });
    const of = async (id?: string) => (await db.query(`SELECT status FROM legal_notices WHERE id = $1`, [id])).rows[0].status;
    expect([await of(a), await of(b), await of(c), await of(d)]).toEqual(["delivered", "failed", "failed", "failed"]);
    await recordDelivery(db, { noticeId: b, messageId: `m-${b}`, outcome: "delivered" });
    expect(await of(b)).toBe("failed");
    // Any other email we send, and nonsense.
    await recordDelivery(db, { noticeId: undefined, messageId: "other", outcome: "delivered" });
    await recordDelivery(db, { noticeId: "nonsense", messageId: "other", outcome: "failed" });
    expect(await status()).toEqual(["delivered 1", "failed 3"]);
  });

  test("the role of the jobs and the webhook may do all of this", async () => {
    await queue(2);
    const [first] = await ids();
    // A copy of the schema has no rights on the schema itself.
    await db.query("GRANT USAGE ON SCHEMA public TO ob_system");
    // As migration 0049 makes it; CI creates the role bare.
    await db.query("ALTER ROLE ob_system BYPASSRLS");
    await db.query("SET LOCAL ROLE ob_system");
    expect(await sendNotices(db, async ({ id }) => `m-${id}`)).toEqual({ sent: 2, failed: 0, waiting: 0 });
    await recordDelivery(db, { noticeId: first, messageId: `m-${first}`, outcome: "delivered" });
    expect(await clearNoticeAddresses(db)).toBe(0);
    await db.query("RESET ROLE");
    expect(await status()).toEqual(["delivered 1", "sent 1"]);
  });

  test("what was never tried loses its address when it is skipped; what was tried keeps it, for the withdrawal", async () => {
    await queue(2);
    const [tried] = await ids();
    await db.query(`UPDATE legal_notices SET attempted_at = now() WHERE id = $1`, [tried]);
    await event("postponed");
    expect(await sendNotices(db, async () => null)).toEqual({ sent: 0, failed: 0, waiting: 0 });
    const { rows } = await db.query(`SELECT id, status, email IS NULL AS no_email, user_id IS NULL AS no_user FROM legal_notices ORDER BY id`);
    expect(rows.map((r) => [r.id === tried, r.status, r.no_email, r.no_user])).toEqual([[true, "skipped", false, false], [false, "skipped", true, true]]);
  });

  test("an address is gone 90 days after the email; that it was sent stays", async () => {
    await queue(3);
    const [old, recent] = await ids();
    await db.query(`UPDATE legal_notices SET status = 'sent', sent_at = now() - interval '91 days' WHERE id = $1`, [old]);
    await db.query(`UPDATE legal_notices SET status = 'sent', sent_at = now() - interval '89 days' WHERE id = $1`, [recent]);
    expect(await clearNoticeAddresses(db)).toBe(1);
    const { rows } = await db.query(`SELECT id, email, user_id, organization_ids FROM legal_notices WHERE email IS NULL`);
    expect(rows).toEqual([{ id: old, email: null, user_id: null, organization_ids: ["o"] }]);
  });
});
