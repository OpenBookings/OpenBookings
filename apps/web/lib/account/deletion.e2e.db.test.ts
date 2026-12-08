/**
 * Account deletion end to end: the real guest Better Auth instance on real
 * Postgres, driven over HTTP the way a guest does it (sign in with an email
 * link, ask to delete, open the emailed link), with the production
 * `beforeDeleteUser` hook (beforeDeleteGuest).
 *
 * Unlike the other DB suites this one COMMITS: Better Auth runs its own pool
 * and transactions, so the flow can't sit inside a test transaction. It
 * therefore only runs against a database on this machine (the local test
 * container, or CI's), cleans up after itself, and is skipped otherwise.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client } from "pg";
import { createGuestAuth } from "@openbookings/auth/guest";
import { DELETED_ACCOUNT_MESSAGE } from "@openbookings/auth/server";
import { REDACTED_MESSAGE_BODY } from "@openbookings/messaging/redaction";
import { applyPendingMigrations, connectionString, seedBooking, seedProperty } from "@openbookings/db/testing";
import { beforeDeleteGuest } from "./deletion";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const isLocal = (() => {
  try {
    return !!connectionString && LOCAL_HOSTS.has(new URL(connectionString).hostname);
  } catch {
    return false;
  }
})();
const describeLocalDb = isLocal ? describe : describe.skip;

const BASE = "http://web.localhost:3002";
const SECRET = "test-secret-test-secret-test-secret-1234";
const RUN = crypto.randomUUID().slice(0, 8);
const emailFor = (who: string) => `${who}-${RUN}@example.test`;

describeLocalDb("guest account deletion, end to end on Postgres", () => {
  let db: Client;
  const mail: Record<string, string> = {};
  let ids: { propertyId: string; roomId: string; ratePlanId: string };
  const hostId = `test-host-${RUN}`;

  const auth = createGuestAuth({
    baseURL: BASE,
    secret: SECRET,
    databaseUrl: connectionString!,
    cookiePrefix: "ob-guest",
    sendMagicLink: async (email, url) => void (mail[`magic:${email}`] = url),
    sendDeleteAccountVerification: async ({ email, url }) => void (mail[`delete:${email}`] = url),
    beforeDeleteUser: beforeDeleteGuest,
  });

  class Jar {
    c = new Map<string, string>();
    header() {
      return [...this.c].map(([k, v]) => `${k}=${v}`).join("; ");
    }
    take(res: Response) {
      for (const sc of res.headers.getSetCookie()) {
        const [kv, ...attrs] = sc.split(";");
        const i = kv!.indexOf("=");
        const k = kv!.slice(0, i).trim();
        const v = kv!.slice(i + 1);
        if (attrs.some((a) => /max-age=0/i.test(a)) || v === "") this.c.delete(k);
        else this.c.set(k, v);
      }
    }
    signedIn() {
      return [...this.c.keys()].some((k) => k.endsWith("session_token"));
    }
  }

  async function open(jar: Jar, url: string) {
    const res = await auth.handler(new Request(url, { headers: { cookie: jar.header(), origin: BASE }, redirect: "manual" }));
    jar.take(res);
    return res;
  }

  async function signIn(email: string) {
    const jar = new Jar();
    await auth.api.signInMagicLink({ body: { email }, headers: new Headers() });
    const res = await open(jar, mail[`magic:${email}`]!);
    return { jar, res };
  }

  /** Asks to delete, then opens the emailed link: the guest's two steps. */
  async function deleteAccount(jar: Jar, email: string) {
    const res = await auth.handler(
      new Request(`${BASE}/api/auth/delete-user`, {
        method: "POST",
        headers: { cookie: jar.header(), origin: BASE, "content-type": "application/json" },
        body: JSON.stringify({}),
      }),
    );
    expect(res.status).toBe(200);
    return open(jar, mail[`delete:${email}`]!);
  }

  const one = async <T>(sql: string, values: unknown[]) => (await db.query(sql, values)).rows[0] as T | undefined;
  const userByEmail = (email: string) => one<{ id: string }>(`SELECT id FROM "user" WHERE email = $1`, [email]);

  async function guestWithStay(who: string, opts: { checkIn: string; status: string }) {
    const email = emailFor(who);
    const { jar } = await signIn(email);
    const user = (await userByEmail(email))!;
    const { bookingId } = await seedBooking(db, ids, { checkIn: opts.checkIn, nights: 2, userId: user.id });
    await db.query(`UPDATE bookings SET status = $2::booking_status WHERE id = $1`, [bookingId, opts.status]);
    return { email, jar, userId: user.id, bookingId };
  }

  beforeAll(async () => {
    db = new Client({ connectionString });
    await db.connect();
    await applyPendingMigrations(db);
    ids = await seedProperty(db);
    await db.query(
      `INSERT INTO "user" (id, first_name, last_name, email, "emailVerified", account_type) VALUES ($1, 'Hanna', 'Host', $2, true, 'business')`,
      [hostId, emailFor("host")],
    );
  });

  afterAll(async () => {
    // The tombstones these tests made are the ones still holding this property's records.
    const tombstones = (
      await db.query(
        `SELECT user_id AS id FROM bookings WHERE hotel_id = $1 UNION SELECT guest_id FROM message_threads WHERE property_id = $1`,
        [ids.propertyId],
      )
    ).rows.map((r) => (r as { id: string }).id);
    const owners = [hostId, ...tombstones];
    await db.query(`DELETE FROM messages WHERE thread_id IN (SELECT id FROM message_threads WHERE property_id = $1)`, [ids.propertyId]);
    await db.query(`DELETE FROM message_threads WHERE property_id = $1`, [ids.propertyId]);
    await db.query(`DELETE FROM reservations WHERE booking_id IN (SELECT id FROM bookings WHERE hotel_id = $1)`, [ids.propertyId]);
    await db.query(`DELETE FROM bookings WHERE hotel_id = $1`, [ids.propertyId]);
    await db.query(`DELETE FROM properties WHERE id = $1`, [ids.propertyId]);
    await db.query(`DELETE FROM "user" WHERE email LIKE $1 OR (id = ANY($2::text[]) AND (deleted_at IS NOT NULL OR id = $3))`, [
      `%-${RUN}@example.test`,
      owners,
      hostId,
    ]);
    await db.end();
  });

  test("a guest with a completed stay can delete their account; the booking stays, with a tombstone", async () => {
    const { email, jar, userId, bookingId } = await guestWithStay("stayed", { checkIn: "2025-06-10", status: "completed" });

    const res = await deleteAccount(jar, email);

    expect(res.status).toBeLessThan(400);
    expect(await one(`SELECT 1 FROM "user" WHERE id = $1`, [userId])).toBeUndefined();
    expect(await one(`SELECT 1 FROM session WHERE "userId" = $1`, [userId])).toBeUndefined();
    expect(await one(`SELECT 1 FROM account WHERE "userId" = $1`, [userId])).toBeUndefined();
    const booking = (await one<{ user_id: string }>(`SELECT user_id FROM bookings WHERE id = $1`, [bookingId]))!;
    expect(booking.user_id).not.toBe(userId);
    const tomb = (await one<Record<string, unknown>>(
      `SELECT name, first_name, last_name, email, image, "emailVerified", account_type, deleted_at FROM "user" WHERE id = $1`,
      [booking.user_id],
    ))!;
    expect(tomb).toMatchObject({ name: "", first_name: "", last_name: "", image: null, emailVerified: false, account_type: "private" });
    expect(tomb.email).toBe(`deleted+${booking.user_id}@invalid`);
    expect(tomb.deleted_at).toBeInstanceOf(Date);
  });

  test("the same email can sign up again, as a fresh account without the old stays", async () => {
    const { email, jar, userId: before } = await guestWithStay("again", { checkIn: "2025-07-10", status: "completed" });
    expect((await deleteAccount(jar, email)).status).toBeLessThan(400);

    const { jar: again } = await signIn(email);
    expect(again.signedIn()).toBe(true);
    const after = (await userByEmail(email))!;
    expect(after.id).not.toBe(before);
    expect(await one(`SELECT 1 FROM bookings WHERE user_id = $1`, [after.id])).toBeUndefined();
  });

  test("nobody can sign in as the tombstone", async () => {
    const { email, jar, bookingId } = await guestWithStay("tomb", { checkIn: "2025-08-10", status: "completed" });
    await deleteAccount(jar, email);
    const tombId = (await one<{ user_id: string }>(`SELECT user_id FROM bookings WHERE id = $1`, [bookingId]))!.user_id;

    // Its address isn't one: Better Auth refuses to even send a sign-in link to it.
    const link = await auth.api
      .signInMagicLink({ body: { email: `deleted+${tombId}@invalid` }, headers: new Headers() })
      .catch((e: { statusCode?: number }) => e);
    expect((link as { statusCode?: number }).statusCode).toBe(400);
    // And should a session ever be made for it, the sign-in hook refuses it.
    const ctx = await auth.$context;
    const made = await ctx.internalAdapter.createSession(tombId).catch((e: { body?: { message?: string } }) => e);
    expect((made as { body?: { message?: string } }).body?.message).toBe(DELETED_ACCOUNT_MESSAGE);
    expect(await one(`SELECT 1 FROM session WHERE "userId" = $1`, [tombId])).toBeUndefined();
  });

  test("a guest who only wrote to a hotel can delete their account; their messages are redacted", async () => {
    const email = emailFor("thread");
    const { jar } = await signIn(email);
    const user = (await userByEmail(email))!;
    const thread = (await one<{ id: string }>(
      `INSERT INTO message_threads (property_id, host_id, guest_id) VALUES ($1, $2, $3) RETURNING id`,
      [ids.propertyId, hostId, user.id],
    ))!;
    await db.query(`INSERT INTO messages (thread_id, sender_id, sender_role, body) VALUES ($1, $2, 'guest', 'call me on 0612345678')`, [
      thread.id,
      user.id,
    ]);
    await db.query(`INSERT INTO messages (thread_id, sender_id, sender_role, body) VALUES ($1, $2, 'host', 'Sure!')`, [thread.id, hostId]);

    expect((await deleteAccount(jar, email)).status).toBeLessThan(400);

    expect(await userByEmail(email)).toBeUndefined();
    const t = (await one<{ guest_id: string; status: string }>(`SELECT guest_id, status FROM message_threads WHERE id = $1`, [thread.id]))!;
    expect(t.status).toBe("closed");
    expect(await one(`SELECT deleted_at FROM "user" WHERE id = $1 AND deleted_at IS NOT NULL`, [t.guest_id])).toBeDefined();
    const msgs = (await db.query(`SELECT sender_role, sender_id, body FROM messages WHERE thread_id = $1 ORDER BY created_at`, [thread.id])).rows;
    expect(msgs).toEqual([
      { sender_role: "guest", sender_id: null, body: REDACTED_MESSAGE_BODY },
      { sender_role: "host", sender_id: hostId, body: "Sure!" },
    ]);
  });

  test("a guest with nothing to keep is deleted outright, without a tombstone", async () => {
    const email = emailFor("nothing");
    const { jar } = await signIn(email);
    const before = (await one<{ n: number }>(`SELECT count(*)::int AS n FROM "user" WHERE deleted_at IS NOT NULL`, []))!.n;

    expect((await deleteAccount(jar, email)).status).toBeLessThan(400);

    expect(await userByEmail(email)).toBeUndefined();
    expect((await one<{ n: number }>(`SELECT count(*)::int AS n FROM "user" WHERE deleted_at IS NOT NULL`, []))!.n).toBe(before);
  });

  test("an upcoming stay still blocks deletion, and then nothing at all changes", async () => {
    const { email, jar, userId, bookingId } = await guestWithStay("upcoming", { checkIn: "2099-06-10", status: "confirmed" });
    const thread = (await one<{ id: string }>(
      `INSERT INTO message_threads (property_id, host_id, guest_id, booking_id) VALUES ($1, $2, $3, $4) RETURNING id`,
      [ids.propertyId, hostId, userId, bookingId],
    ))!;
    await db.query(`INSERT INTO messages (thread_id, sender_id, sender_role, body) VALUES ($1, $2, 'guest', 'arriving late')`, [thread.id, userId]);

    const res = await deleteAccount(jar, email);

    expect(res.status).toBe(409);
    expect(((await res.json()) as { code?: string }).code).toBe("UPCOMING_STAY");
    expect(await userByEmail(email)).toBeDefined();
    expect(await one(`SELECT 1 FROM bookings WHERE id = $1 AND user_id = $2`, [bookingId, userId])).toBeDefined();
    // Before the fix the anonymisation ran (and committed) even when the delete then failed.
    expect(await one(`SELECT 1 FROM messages WHERE thread_id = $1 AND sender_id = $2 AND body = 'arriving late'`, [thread.id, userId])).toBeDefined();
    expect(await one(`SELECT 1 FROM message_threads WHERE id = $1 AND status = 'open'`, [thread.id])).toBeDefined();
  });
});
