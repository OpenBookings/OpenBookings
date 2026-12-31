/**
 * The host reservations query against a real Postgres: which bookings a host
 * sees, and what the screen gets for each. Same harness as the listings
 * suites: a throwaway Neon branch in CI, rolled back per test, skipped
 * locally without DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Client } from "pg";
import type { SessionLike } from "@openbookings/authz";
import { confirmBookingPolicy, recordOutsideRefund } from "@openbookings/db";
import { applyPendingMigrations } from "@/app/(dashboard)/dashboard/listings/_lib/pending-migrations";
import { DEMO_ORG_ID } from "@openbookings/mode";
import { userOwnsProperty } from "@openbookings/authz";
import { bookingReference } from "@openbookings/db/booking-reference";
import {
  findReservationsByReference,
  loadHostReservation,
  loadHostReservations,
  loadPropertyTimezone,
  loadUpcomingReservations,
  searchHostReservations,
} from "./query";

const connectionString = process.env.DATABASE_URL;
if (!connectionString && process.env.CI) {
  throw new Error("DATABASE_URL is not set but CI is. The Verify job must provide a database for this suite.");
}
const describeWithDb = connectionString ? describe : describe.skip;

describeWithDb("loadHostReservations against Postgres", () => {
  let db: Client;
  let owner: string;
  let stranger: string;
  let bookingId: string;
  let propertyId: string;
  let guest: string;

  const session = (id: string): SessionLike => ({ user: { id, account_type: "business" } });
  /** getPropertyScopedDb's shape, bound to this transaction and the test property. */
  const propertyDb = (s: SessionLike) => ({
    query: async <T,>(sql: string, values: unknown[] = []) =>
      (await db.query(sql, [s.user.id, propertyId, ...values])).rows as T[],
  });
  const one = async (sql: string, values: unknown[]) => (await db.query(sql, values)).rows[0] as { id: string };

  async function createUser(accountType: "private" | "business") {
    const id = `test-${accountType}-${crypto.randomUUID()}`;
    await db.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'Emma Test', $2, true, $3::account_type)`,
      [id, `${id}@example.test`, accountType],
    );
    return id;
  }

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
    owner = await createUser("business");
    stranger = await createUser("business");
    guest = await createUser("private");

    const property = await one(
      `INSERT INTO properties (name, slug, address_line_1, city, country, timezone, location,
         check_in_time, check_out_time, owner_user_id, is_active, cancellation_tier)
       VALUES ('Test Property', $1, '1 Test Street', 'Amsterdam', 'NL', 'Europe/Amsterdam',
               ST_SetSRID(ST_MakePoint(4.9041, 52.3676), 4326), '15:00', '11:00', $2, true, 'flex')
       RETURNING id`,
      [`test-property-${crypto.randomUUID()}`, owner],
    );
    propertyId = property.id;
    const room = await one(
      `INSERT INTO rooms (property_id, name, base_occupancy, max_adults, total_units, is_active)
       VALUES ($1, 'Deluxe', 2, 2, 3, true) RETURNING id`,
      [property.id],
    );
    const rate = await one(
      `INSERT INTO rate_plans (room_id, name, bar_cents, is_refundable, is_active) VALUES ($1, 'Room only', 10000, true, true) RETURNING id`,
      [room.id],
    );
    bookingId = (
      await one(
        `INSERT INTO bookings (hotel_id, user_id, check_in_date, check_out_date, status, rooms_total_cents, total_cents)
         VALUES ($1, $2, CURRENT_DATE + 30, CURRENT_DATE + 32, 'pending', 40000, 40000) RETURNING id`,
        [property.id, guest],
      )
    ).id;
    for (let i = 0; i < 2; i += 1) {
      await db.query(
        `INSERT INTO reservations (booking_id, room_id, rate_plan_id, adults, total_nights, price_per_night_cents, total_cents)
         VALUES ($1, $2, $3, 2, 2, 10000, 20000)`,
        [bookingId, room.id, rate.id],
      );
    }
    await confirmBookingPolicy(db, { bookingId, confirmedAt: new Date() });
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  test("the owner sees the booking, its two rooms, and can cancel it", async () => {
    const list = await loadHostReservations(session(owner), propertyId, propertyDb(session(owner)));
    const booking = list.find((r) => r.id === bookingId);
    expect(booking?.rooms).toHaveLength(2);
    expect(booking?.actions).toContain("cancel");
    expect(booking?.guestName).toBe("Emma Test");
  });

  test("the party by age band, the cots and beds, and what the hotel collects", async () => {
    await db.query(
      `UPDATE reservations SET infants = 1, cots = 1, pay_at_property_cents = 5050
       WHERE id = (SELECT id FROM reservations WHERE booking_id = $1 LIMIT 1)`,
      [bookingId],
    );
    const booking = (await loadHostReservations(session(owner), propertyId, propertyDb(session(owner)))).find((r) => r.id === bookingId);
    expect(booking).toMatchObject({ guests: 4, partyLabel: "4 adults, 1 infant", extrasLabel: "1 cot", atHotelCents: 5050 });
  });

  test("tourist tax refunded on its own comes off the tax left, not the room price, even while Stripe refused it, as the server counts", async () => {
    await db.query(
      `UPDATE reservations SET nights = (
         SELECT jsonb_agg(n || '{"touristTaxCents": 200}'::jsonb) FROM jsonb_array_elements(nights) n
       ) WHERE booking_id = $1`,
      [bookingId],
    );
    for (const status of ["succeeded", "failed"]) {
      await db.query(
        `INSERT INTO refunds (booking_id, reason, accommodation_cents, tourist_tax_cents, amount_cents, status, idempotency_key)
         VALUES ($1, 'goodwill', 0, 300, 300, $2::payment_status, $3)`,
        [bookingId, status, `test:${crypto.randomUUID()}`],
      );
    }
    const booking = (await loadHostReservations(session(owner), propertyId, propertyDb(session(owner)))).find((r) => r.id === bookingId);
    expect(booking?.refundLeft).toEqual({ roomPriceCents: 40_000, touristTaxCents: 200 });
    // The guest hasn't had the refused one, so it doesn't show as refunded.
    expect(booking?.refundedCents).toBe(300);
  });

  test("a refund the host made in their own Stripe shows as its own line, and counts as refunded", async () => {
    const pi = `pi_${crypto.randomUUID()}`;
    await db.query(`UPDATE bookings SET stripe_payment_intent_id = $2 WHERE id = $1`, [bookingId, pi]);
    await recordOutsideRefund(db, {
      source: "stripe_dashboard",
      stripeId: `re_${crypto.randomUUID()}`,
      paymentIntentId: pi,
      chargeId: null,
      stripeAccountId: "acct_x",
      amountCents: 7_500,
      occurredAt: new Date("2031-01-02T09:00:00Z"),
    });
    const booking = (await loadHostReservations(session(owner), propertyId, propertyDb(session(owner)))).find((r) => r.id === bookingId);
    expect(booking?.refundedCents).toBe(7_500);
    expect(booking?.outsideRefunds).toEqual([
      { kind: "refund", amountCents: 7_500, at: expect.stringMatching(/^2031-01-02T09:00:00/), split: null },
    ]);
    expect(booking?.refundIssue).toBe(false);
  });

  test("another host sees nothing", async () => {
    const list = await loadHostReservations(session(stranger), propertyId, propertyDb(session(stranger)));
    expect(list.find((r) => r.id === bookingId)).toBeUndefined();
  });

  test("a deleted guest's stay stays listed, as Former guest, and their old name no longer finds it", async () => {
    // What deleting the account leaves (0065, apps/web/lib/account/deletion.ts): a tombstone holds the booking.
    await db.query(
      `UPDATE "user" SET first_name = '', last_name = '', email = 'deleted+' || id || '@invalid', deleted_at = now() WHERE id = $1`,
      [guest],
    );
    const booking = (await loadHostReservations(session(owner), propertyId, propertyDb(session(owner)))).find((r) => r.id === bookingId);
    expect(booking?.guestName).toBe("Former guest");
    const byName = await searchHostReservations(session(owner), propertyId, "emma", 12, propertyDb(session(owner)));
    expect(byName.reservations).toEqual([]);
    const byRef = await searchHostReservations(session(owner), propertyId, bookingReference(bookingId), 12, propertyDb(session(owner)));
    expect(byRef.reservations.map((r) => r.guestName)).toEqual(["Former guest"]);
  });

  test("the overview's today follows the hotel's timezone, which only its hosts can read", async () => {
    expect(await loadPropertyTimezone(session(owner), propertyId, propertyDb(session(owner)), false)).toBe("Europe/Amsterdam");
    expect(await loadPropertyTimezone(session(stranger), propertyId, propertyDb(session(stranger)), false)).toBeNull();
  });

  /** A paid booking for `guest` (or another guest) at the test hotel, `from`..`to` days from today. */
  async function addBooking(from: number, to: number, status: string, guestId: string = guest) {
    return (
      await one(
        `INSERT INTO bookings (hotel_id, user_id, check_in_date, check_out_date, status, rooms_total_cents, total_cents)
         VALUES ($1, $2, CURRENT_DATE + $3::int, CURRENT_DATE + $4::int, $5, 10000, 10000) RETURNING id`,
        [propertyId, guestId, from, to, status],
      )
    ).id;
  }
  const owners = () => [session(owner), propertyId, 12, propertyDb(session(owner))] as const;

  describe("the next bookings (the Reservations page without a search)", () => {
    test("lists the stays not over yet by check-in, and counts them all", async () => {
      const staying = await addBooking(-2, 1, "checked_in");
      const leavingToday = await addBooking(-3, 0, "checked_in");
      const over = await addBooking(-5, -1, "completed");
      const cancelled = await addBooking(3, 5, "cancelled");
      const noShow = await addBooking(-1, 2, "no_show");

      const { reservations, total } = await loadUpcomingReservations(...owners());
      const ids = reservations.map((r) => r.id);
      expect(ids).toEqual([leavingToday, staying, bookingId]);
      expect(total).toBe(3);
      for (const hidden of [over, cancelled, noShow]) expect(ids).not.toContain(hidden);
    });

    test("a guest who left early drops off once they've gone", async () => {
      const goneYesterday = await addBooking(-3, 3, "checked_in");
      await db.query(`UPDATE bookings SET departed_early_on = CURRENT_DATE - 2 WHERE id = $1`, [goneYesterday]);
      const leavingToday = await addBooking(-3, 3, "checked_in");
      await db.query(`UPDATE bookings SET departed_early_on = CURRENT_DATE - 1 WHERE id = $1`, [leavingToday]);

      const ids = (await loadUpcomingReservations(...owners())).reservations.map((r) => r.id);
      expect(ids).toContain(leavingToday);
      expect(ids).not.toContain(goneYesterday);
    });

    test("shows only as many as asked, and still counts the rest", async () => {
      await addBooking(1, 2, "confirmed");
      await addBooking(2, 3, "confirmed");
      const { reservations, total } = await loadUpcomingReservations(session(owner), propertyId, 2, propertyDb(session(owner)));
      expect(reservations).toHaveLength(2);
      expect(total).toBe(3);
    });

    test("another host sees nothing", async () => {
      const { reservations, total } = await loadUpcomingReservations(session(stranger), propertyId, 12, propertyDb(session(stranger)));
      expect(reservations).toEqual([]);
      expect(total).toBe(0);
    });
  });

  describe("searching the Reservations page", () => {
    test("finds a guest by first name, last name or both, past stays and cancelled ones included, newest first", async () => {
      const past = await addBooking(-400, -398, "completed");
      const cancelled = await addBooking(60, 62, "cancelled");
      for (const text of ["emma", "TEST", "emma test", "  test   emma "]) {
        const { reservations, total } = await searchHostReservations(session(owner), propertyId, text, 12, propertyDb(session(owner)));
        expect(reservations.map((r) => r.id)).toEqual([cancelled, bookingId, past]);
        expect(total).toBe(3);
      }
    });

    test("every word must match, and wildcards are taken literally", async () => {
      const search = (text: string) => searchHostReservations(session(owner), propertyId, text, 12, propertyDb(session(owner)));
      expect((await search("emma jansen")).reservations).toEqual([]);
      expect((await search("m_a")).reservations).toEqual([]);
      expect((await search("%%")).reservations).toEqual([]);
      expect((await search("e")).reservations).toEqual([]);
    });

    test("a name that also reads as a reference is still found by name", async () => {
      const adelaide = `test-private-${crypto.randomUUID()}`;
      await db.query(
        `INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'Adelaide Brown', $2, true, 'private')`,
        [adelaide, `${adelaide}@example.test`],
      );
      const hers = await addBooking(5, 7, "confirmed", adelaide);
      const { reservations } = await searchHostReservations(session(owner), propertyId, "Adelaide", 12, propertyDb(session(owner)));
      expect(reservations.map((r) => r.id)).toEqual([hers]);
    });

    test("every word typed counts, however many there are", async () => {
      const search = (text: string) => searchHostReservations(session(owner), propertyId, text, 12, propertyDb(session(owner)));
      expect((await search("e m m a t e s t")).reservations.map((r) => r.id)).toEqual([bookingId]);
      expect((await search("e m m a t e s t z")).reservations).toEqual([]);
    });

    test("finds a booking by its reference however it is typed", async () => {
      const ref = bookingReference(bookingId);
      for (const text of [ref, ref.toLowerCase().replace(/-/g, " "), `#${bookingId.slice(0, 8)}`, bookingId]) {
        const { reservations } = await searchHostReservations(session(owner), propertyId, text, 12, propertyDb(session(owner)));
        expect(reservations.map((r) => r.id)).toEqual([bookingId]);
      }
    });

    test("another host finds nothing", async () => {
      const { reservations } = await searchHostReservations(session(stranger), propertyId, "emma", 12, propertyDb(session(stranger)));
      expect(reservations).toEqual([]);
    });
  });

  test("⌘K finds a booking from the first characters of its reference, and never by name", async () => {
    const find = (s: SessionLike, raw: string) => findReservationsByReference(s, propertyId, raw, 5, propertyDb(s));
    const head = bookingId.slice(0, 4).toUpperCase();
    expect((await find(session(owner), `OB-${head}`)).map((r) => r.id)).toEqual([bookingId]);
    expect((await find(session(owner), bookingReference(bookingId))).map((r) => r.id)).toEqual([bookingId]);
    expect(await find(session(owner), "emma")).toEqual([]);
    expect(await find(session(stranger), `OB-${head}`)).toEqual([]);
  });

  test("one booking by ID for the panel, past ones too, and only for its own hotel's hosts", async () => {
    const past = await addBooking(-400, -398, "completed");
    expect((await loadHostReservation(session(owner), propertyId, past, propertyDb(session(owner))))?.id).toBe(past);
    expect(await loadHostReservation(session(stranger), propertyId, past, propertyDb(session(stranger)))).toBeNull();
    expect(await loadHostReservation(session(owner), propertyId, "not-a-uuid", propertyDb(session(owner)))).toBeNull();
  });

  describe("a leftover demo membership", () => {
    beforeEach(async () => {
      await db.query(
        `INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Demo', 'demo-test', NOW()) ON CONFLICT (id) DO NOTHING`,
        [DEMO_ORG_ID],
      );
      await db.query(`UPDATE properties SET organization_id = $1, owner_user_id = NULL WHERE id = $2`, [DEMO_ORG_ID, propertyId]);
      await db.query(
        `INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt") VALUES (gen_random_uuid()::text, $1, $2, 'owner', NOW())`,
        [DEMO_ORG_ID, stranger],
      );
    });
    const ownsDeps = (testing: boolean) => ({
      testing,
      queryOne: async <T,>(sql: string, values: unknown[] = []) => ((await db.query(sql, values)).rows[0] ?? null) as T | null,
    });

    test("grants nothing with testing mode off", async () => {
      const list = await loadHostReservations(session(stranger), propertyId, propertyDb(session(stranger)), new Date(), false);
      expect(list.find((r) => r.id === bookingId)).toBeUndefined();
      expect(await userOwnsProperty(session(stranger), propertyId, ownsDeps(false))).toBe(false);
    });

    test("applies with testing mode on", async () => {
      const list = await loadHostReservations(session(stranger), propertyId, propertyDb(session(stranger)), new Date(), true);
      expect(list.find((r) => r.id === bookingId)).toBeDefined();
      expect(await userOwnsProperty(session(stranger), propertyId, ownsDeps(true))).toBe(true);
    });
  });
});
