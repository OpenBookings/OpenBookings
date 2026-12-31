/**
 * "Tag a booking" against a real Postgres: before the host types, only the
 * bookings a question is likely about; typing searches all of them.
 * Rolled back per test; skipped locally without DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { applyPendingMigrations, connectionString, describeWithDb, seedBooking, seedGuest, seedProperty } from "@openbookings/db/testing";
import { bookingReference } from "@openbookings/db/booking-reference";
import { resolveLinked, searchLinkables, USEFUL_BOOKINGS, type SupportScope } from "./tickets";

let db: Client;

describeWithDb("Tag a booking", () => {
  let scope: SupportScope;
  let ids: Awaited<ReturnType<typeof seedProperty>>;
  let guest: string;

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
    const orgId = `test-link-org-${crypto.randomUUID()}`;
    const userId = `test-link-${crypto.randomUUID()}`;
    await db.query(`INSERT INTO organization (id, name, slug, "createdAt") VALUES ($1, 'Org', $1, now())`, [orgId]);
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'Host', $2, true, 'business'::account_type)`,
      [userId, `${userId}@example.test`],
    );
    await db.query(`INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt") VALUES ($1, $2, $3, 'owner', now())`, [
      `m-${userId}`,
      orgId,
      userId,
    ]);
    ids = await seedProperty(db);
    await db.query(`UPDATE properties SET organization_id = $2 WHERE id = $1`, [ids.propertyId, orgId]);
    guest = await seedGuest(db);
    scope = {
      orgId,
      userId,
      canSeeAll: true,
      db: {
        query: async (sql: string, values: unknown[] = []) => (await db.query(sql, [orgId, ...values])).rows,
        queryOne: async (sql: string, values: unknown[] = []) => (await db.query(sql, [orgId, ...values])).rows[0] ?? null,
      },
    } as unknown as SupportScope;
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  /** A booking of `nights` from `checkInOffset` days from today, made `bookedDaysAgo` days ago. */
  async function booking(checkInOffset: number, opts: { nights?: number; bookedDaysAgo?: number; status?: string } = {}) {
    const checkIn = new Date(Date.now() + checkInOffset * 86_400_000).toISOString().slice(0, 10);
    const { bookingId } = await seedBooking(db, ids, { checkIn, nights: opts.nights ?? 2, userId: guest });
    await db.query(`UPDATE bookings SET status = $2, created_at = now() - make_interval(days => $3) WHERE id = $1`, [
      bookingId,
      opts.status ?? "confirmed",
      opts.bookedDaysAgo ?? 60,
    ]);
    return bookingId;
  }
  const shown = async (search = "") => (await searchLinkables(scope, "booking", search)).map((o) => o.id);

  test("before typing: staying now, arriving soon, just left; not the old or far-off ones", async () => {
    const staying = await booking(-1, { nights: 3 });
    const arriving = await booking(5);
    const arrivingLater = await booking(20);
    const left = await booking(-6, { nights: 2 });
    const longAgo = await booking(-200);
    const farOff = await booking(120);
    const farOffJustBooked = await booking(150, { bookedDaysAgo: 1 });
    const abandoned = await booking(3, { status: "pending" });

    expect(await shown()).toEqual([staying, arriving, arrivingLater, left, farOffJustBooked]);
    for (const id of [longAgo, farOff, abandoned]) expect(await shown()).not.toContain(id);
  });

  test("at most a handful before typing", async () => {
    for (let i = 0; i < USEFUL_BOOKINGS.limit + 3; i++) await booking(i + 1);
    expect(await shown()).toHaveLength(USEFUL_BOOKINGS.limit);
  });

  test("typing finds any booking: by reference as written, partly typed, or guest name", async () => {
    const longAgo = await booking(-200);
    const ref = bookingReference(longAgo);
    expect(await shown(ref)).toEqual([longAgo]);
    expect(await shown(ref.slice(0, 7))).toContain(longAgo);
    expect(await shown(ref.toLowerCase().replace("ob-", "#"))).toEqual([longAgo]);
    // A whole booking id, pasted from a URL or an email.
    expect(await shown(longAgo)).toEqual([longAgo]);
    expect(await shown(longAgo.toUpperCase())).toEqual([longAgo]);
    const name = (await db.query(`SELECT name FROM "user" WHERE id = $1`, [guest])).rows[0].name as string;
    expect(await shown(name.slice(0, 4))).toContain(longAgo);
  });

  test("the support team reads a linked item with its reference and hotel, never the guest", async () => {
    await db.query(`UPDATE properties SET name = 'Hotel One' WHERE id = $1`, [ids.propertyId]);
    const id = await booking(5);
    expect((await resolveLinked(scope, "booking", id))?.about).toBe(`${bookingReference(id)} · Hotel One`);
    expect((await resolveLinked(scope, "listing", ids.propertyId))?.about).toBe("Hotel One");
  });
});
