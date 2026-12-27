/**
 * deleteGuestAccount on Postgres: what moves to the tombstone, what is
 * removed, and that a refusal leaves everything as it was. Every test runs in
 * a transaction that is rolled back; skipped without DATABASE_URL. The full
 * flow through Better Auth is in deletion.e2e.db.test.ts.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrations, connectionString, describeWithDb, seedBooking, seedGuest, seedProperty } from "@openbookings/db/testing";
import { addSuppression, suppressedEmails } from "@openbookings/db/email-suppressions";
import { deleteGuestAccount } from "./deletion";

describeWithDb("deleteGuestAccount against Postgres", () => {
  let db: Client;
  let ids: { propertyId: string; roomId: string; ratePlanId: string };
  let guest: string;

  const run = async (sql: string, values: unknown[]) => (await db.query(sql, values)).rows;
  const one = async <T>(sql: string, values: unknown[]) => (await db.query(sql, values)).rows[0] as T | undefined;
  const TODAY = "2026-12-08";

  beforeAll(async () => {
    db = new Client({ connectionString });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    await db.query("BEGIN");
    await applyPendingMigrations(db);
    ids = await seedProperty(db);
    guest = await seedGuest(db);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  test("forgets that we couldn't email the address, and nobody else's", async () => {
    const { email } = (await one<{ email: string }>(`SELECT email FROM "user" WHERE id = $1`, [guest]))!;
    await addSuppression({ id: "theirs", type: "email", value: email, reason: "spam_complaint" }, run);
    await addSuppression({ id: "other", type: "email", value: "other@example.test", reason: "hard_bounce" }, run);
    await deleteGuestAccount(guest, run, TODAY);
    expect([...(await suppressedEmails([email, "other@example.test"], run))]).toEqual(["other@example.test"]);
  });

  test("moves every record that stays to one tombstone, and deletes the rest", async () => {
    const { bookingId, reservationIds } = await seedBooking(db, ids, { checkIn: "2026-06-10", nights: 2, userId: guest });
    await db.query(`UPDATE bookings SET status = 'completed' WHERE id = $1`, [bookingId]);
    const intent = (await one<{ id: string }>(
      `INSERT INTO booking_intents (user_id, property_id, check_in_date, check_out_date, hold_expires_at, snapshot, total_cents, booking_id, status)
       VALUES ($1, $2, '2026-06-10', '2026-06-12', now(), '{}'::jsonb, 20000, $3, 'paid') RETURNING id`,
      [guest, ids.propertyId, bookingId],
    ))!;
    await db.query(
      `INSERT INTO booking_events (booking_id, kind, actor_kind, actor_id) VALUES ($1, 'cancelled', 'guest', $2), ($1, 'note', 'host', 'some-host')`,
      [bookingId, guest],
    );
    await db.query(
      `INSERT INTO refunds (booking_id, reservation_id, reason, accommodation_cents, tourist_tax_cents, amount_cents, idempotency_key, created_by)
       VALUES ($1, $2, 'guest_cancellation', 100, 0, 100, $3, $4)`,
      [bookingId, reservationIds[0], `test-${crypto.randomUUID()}`, guest],
    );
    await db.query(`INSERT INTO guest_profile (user_id, phone) VALUES ($1, '+31612345678')`, [guest]);
    await db.query(`INSERT INTO review_tokens (token_hash, booking_id, expires_at) VALUES (sha256('t'::bytea), $1, now() + interval '7 days')`, [bookingId]);
    const email = (await one<{ email: string }>(`SELECT email FROM "user" WHERE id = $1`, [guest]))!.email;
    await db.query(
      `INSERT INTO verification (id, identifier, value, "expiresAt") VALUES ($1, 'magic-token', $2, now() + interval '15 minutes'),
              ($3, 'someone-else', '{"email":"other@example.test"}', now() + interval '15 minutes')`,
      [crypto.randomUUID(), JSON.stringify({ email, name: "" }), crypto.randomUUID()],
    );

    const { tombstoneId } = await deleteGuestAccount(guest, run, TODAY);

    expect(tombstoneId).toStartWith("deleted-");
    expect(await one(`SELECT 1 FROM "user" WHERE id = $1`, [guest])).toBeUndefined();
    expect(await one(`SELECT 1 FROM guest_profile WHERE user_id = $1`, [guest])).toBeUndefined();
    expect((await one<{ user_id: string }>(`SELECT user_id FROM bookings WHERE id = $1`, [bookingId]))!.user_id).toBe(tombstoneId!);
    expect((await one<{ user_id: string }>(`SELECT user_id FROM booking_intents WHERE id = $1`, [intent.id]))!.user_id).toBe(tombstoneId!);
    const events = (await db.query(`SELECT actor_kind, actor_id FROM booking_events WHERE booking_id = $1 ORDER BY actor_kind`, [bookingId])).rows;
    expect(events).toEqual([
      { actor_kind: "guest", actor_id: tombstoneId },
      { actor_kind: "host", actor_id: "some-host" },
    ]);
    expect((await one<{ created_by: string }>(`SELECT created_by FROM refunds WHERE booking_id = $1`, [bookingId]))!.created_by).toBe(tombstoneId!);
    expect(await one(`SELECT 1 FROM review_tokens WHERE booking_id = $1`, [bookingId])).toBeUndefined();
    expect((await db.query(`SELECT identifier FROM verification WHERE identifier IN ('magic-token', 'someone-else')`)).rows).toEqual([
      { identifier: "someone-else" },
    ]);
    // Nothing in the guest's own name left anywhere: the tombstone carries none of it.
    const tomb = (await one<Record<string, unknown>>(`SELECT name, first_name, last_name, email FROM "user" WHERE id = $1`, [tombstoneId]))!;
    expect(tomb).toEqual({ name: "", first_name: "", last_name: "", email: `deleted+${tombstoneId}@invalid` });
  });

  test("two deleted guests get a tombstone each", async () => {
    const other = await seedGuest(db);
    await seedBooking(db, ids, { checkIn: "2026-06-10", nights: 1, userId: guest });
    await seedBooking(db, ids, { checkIn: "2026-06-10", nights: 1, userId: other });
    const a = await deleteGuestAccount(guest, run, TODAY);
    const b = await deleteGuestAccount(other, run, TODAY);
    expect(a.tombstoneId).not.toBe(b.tombstoneId);
  });

  test("a guest with nothing to keep leaves no tombstone", async () => {
    expect(await deleteGuestAccount(guest, run, TODAY)).toEqual({ tombstoneId: null });
    expect(await one(`SELECT 1 FROM "user" WHERE id = $1`, [guest])).toBeUndefined();
  });

  test("an upcoming stay refuses it before anything changes", async () => {
    const { bookingId } = await seedBooking(db, ids, { checkIn: "2026-12-20", nights: 2, userId: guest });
    await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [bookingId]);
    await db.query(`INSERT INTO consent_log (consent_id, event_type, categories, banner_version, app, user_id, idempotency_key, expires_at)
                    VALUES (gen_random_uuid(), 'granted', '{}'::jsonb, 'v1', 'web', $1, gen_random_uuid(), now() + interval '1 year')`, [guest]);
    const err = await deleteGuestAccount(guest, run, TODAY).catch((e) => e);
    expect(err?.body?.code).toBe("UPCOMING_STAY");
    expect(await one(`SELECT 1 FROM consent_log WHERE user_id = $1`, [guest])).toBeDefined();
  });

  test("a hard delete of a user who still has bookings is refused by the database (0065)", async () => {
    await seedBooking(db, ids, { checkIn: "2026-06-10", nights: 1, userId: guest });
    await db.query("SAVEPOINT hard_delete");
    const err = await db.query(`DELETE FROM "user" WHERE id = $1`, [guest]).catch((e) => e);
    await db.query("ROLLBACK TO SAVEPOINT hard_delete");
    expect(err?.code).toBe("23503");
    expect(err?.constraint).toBe("bookings_user_id_fkey");
  });
});
