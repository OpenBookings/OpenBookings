import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { POLICY_VERSION } from "@openbookings/pricing";
import { ADMIN_ACTOR, recordBookingEvent } from "../booking-events";
import { confirmBookingPolicy } from "../reservation-policy";
import { applyPendingMigrations, connectionString, describeWithDb, seedBooking, seedProperty } from "../testing/db-harness";
import { cancelRooms, issueGoodwillRefund, markNoShow, recordEarlyDeparture, type LifecycleDb } from "./index";
import { compareRules, recheckRefunds } from "./rules-check";

const DAY = 86_400_000;
const CHECK_IN = "2031-11-10";
const CHECK_IN_AT = Date.parse("2031-11-10T14:00:00Z");
const REV3 = "annex-b-2026-10-30-rev3";

describeWithDb("checking refunds against their own rules", () => {
  let db: Client;
  let ids: Awaited<ReturnType<typeof seedProperty>>;
  const guest = { kind: "guest" as const, userId: "test-guest" };
  const host = { kind: "host" as const, userId: "test-host" };
  const lifecycleDb = (): LifecycleDb => ({ query: (text, values) => db.query(text, values), transaction: (fn) => fn(lifecycleDb()) });
  const deps = (now: number) => ({ refund: async () => ({ id: `re_${crypto.randomUUID()}`, status: "succeeded" as const }), now: () => new Date(now), db: lifecycleDb() });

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
    await db.query("DELETE FROM refunds");
    ids = await seedProperty(db, { tier: "flex" });
    await db.query(`UPDATE properties SET stripe_account_id = $2 WHERE id = $1`, [ids.propertyId, `acct_${crypto.randomUUID()}`]);
    await db.query(`INSERT INTO tourist_tax_rules (property_id, effective_from, charges) VALUES ($1, '2026-01-01', $2::jsonb)`, [
      ids.propertyId,
      JSON.stringify([{ kind: "fixed", amountCents: 300, perPerson: false, perNight: true, perRoom: true }]),
    ]);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  /** €100 and €3 tax a night. */
  const booking = async (policyVersion: string, nights = 3, confirmedAt = CHECK_IN_AT - 40 * DAY, rooms = 1) => {
    const { bookingId } = await seedBooking(db, ids, { checkIn: CHECK_IN, nights, rooms });
    await confirmBookingPolicy(db, { bookingId, confirmedAt: new Date(confirmedAt), policyVersion });
    return bookingId;
  };

  test("every kind of refund comes out the same again, under old and current rules", async () => {
    const seeded = (await recheckRefunds(db)).checked;
    for (const rules of [REV3, POLICY_VERSION]) {
      const ok = async (result: Promise<{ ok: boolean }>) => expect((await result).ok).toBe(true);
      await ok(cancelRooms(deps(CHECK_IN_AT - 10 * DAY), { bookingId: await booking(rules), actor: guest, reservationIds: null }));
      await ok(cancelRooms(deps(CHECK_IN_AT - 1000), { bookingId: await booking(rules), actor: guest, reservationIds: null }));
      await ok(cancelRooms(deps(CHECK_IN_AT - 1000), { bookingId: await booking(rules), actor: host, reservationIds: null }));
      await ok(markNoShow(deps(CHECK_IN_AT + DAY), { bookingId: await booking(rules), actor: host }));
      await ok(recordEarlyDeparture(deps(CHECK_IN_AT + DAY), { bookingId: await booking(rules, 10), actor: host, lastNightStayed: CHECK_IN }));
      await ok(recordEarlyDeparture(deps(CHECK_IN_AT + DAY), { bookingId: await booking(rules, 10), actor: host, lastNightStayed: CHECK_IN, roomRefundCents: 45_050 }));
    }
    const { rows } = await db.query(`SELECT count(*)::int AS n FROM refunds`);
    // One more than the refunds: rev. 3 refunds nothing after a no-show.
    expect(await recheckRefunds(db)).toEqual({ checked: seeded + rows[0].n + 1, differences: [] });
    expect(rows[0].n).toBeGreaterThan(9);
  });

  test("a refund the host chose freely is not the rules' business, and a capped one is right", async () => {
    const seeded = (await recheckRefunds(db)).checked;
    const bookingId = await booking(POLICY_VERSION);
    const free = await issueGoodwillRefund(deps(CHECK_IN_AT - 20 * DAY), { bookingId, actor: { ...host, via: "admin" }, roomPriceCents: 5000, touristTax: false });
    expect(free.ok).toBe(true);
    await cancelRooms(deps(CHECK_IN_AT - 10 * DAY), { bookingId, actor: guest, reservationIds: null });
    expect(await recheckRefunds(db)).toEqual({ checked: seeded + 1, differences: [] });
  });

  const only = async (bookingId: string) => (await recheckRefunds(db)).differences.filter((d) => d.bookingId === bookingId);
  const reservationOf = async (bookingId: string) =>
    (await db.query(`SELECT id FROM reservations WHERE booking_id = $1`, [bookingId])).rows[0].id as string;
  const refundOf = async (bookingId: string) =>
    (await db.query(`SELECT id FROM refunds WHERE booking_id = $1`, [bookingId])).rows[0].id as string;

  test("names a refund worked out with a deadline that isn't the rules'", async () => {
    const bookingId = await booking(POLICY_VERSION);
    await db.query(`UPDATE reservations SET full_refund_until = $2 WHERE booking_id = $1`, [bookingId, new Date(CHECK_IN_AT - 10 * DAY)]);
    await cancelRooms(deps(CHECK_IN_AT - 2 * DAY), { bookingId, actor: guest, reservationIds: null });
    expect(await only(bookingId)).toEqual([
      { refundId: await refundOf(bookingId), bookingId, reservationId: await reservationOf(bookingId), policyVersion: POLICY_VERSION, recordedCents: 900, recalculatedCents: 30_900 },
    ]);
    await db.query(`UPDATE reservations SET policy_version = 'annex-b-2099-rev9' WHERE booking_id = $1`, [bookingId]);
    expect(await only(bookingId)).toMatchObject([{ policyVersion: "annex-b-2099-rev9", recalculatedCents: null }]);
  });

  test("names a refund that should be there and isn't", async () => {
    const bookingId = await booking(REV3);
    await markNoShow(deps(CHECK_IN_AT + DAY), { bookingId, actor: host });
    expect(await only(bookingId)).toEqual([]); // rev. 3 refunds nothing
    await db.query(`UPDATE reservations SET policy_version = $2 WHERE booking_id = $1`, [bookingId, POLICY_VERSION]);
    expect(await only(bookingId)).toEqual([
      { refundId: null, bookingId, reservationId: await reservationOf(bookingId), policyVersion: POLICY_VERSION, recordedCents: 0, recalculatedCents: 900 },
    ]);
  });

  test("names a cancelled room without its refund, by who cancelled it", async () => {
    for (const [actor, cents] of [[guest, 900], [host, 30_900]] as const) {
      const bookingId = await booking(POLICY_VERSION);
      await cancelRooms(deps(CHECK_IN_AT - 1000), { bookingId, actor, reservationIds: null });
      await db.query(`DELETE FROM refunds WHERE booking_id = $1`, [bookingId]);
      expect(await only(bookingId)).toMatchObject([{ refundId: null, recordedCents: 0, recalculatedCents: cents }]);
    }
  });

  test("a free refund makes up for one room without its refund, not for two", async () => {
    const bookingId = await booking(POLICY_VERSION, 3, undefined, 2);
    const free = await issueGoodwillRefund(deps(CHECK_IN_AT - 20 * DAY), { bookingId, actor: { ...host, via: "admin" }, roomPriceCents: 900, touristTax: false });
    expect(free.ok).toBe(true);
    await cancelRooms(deps(CHECK_IN_AT - 1000), { bookingId, actor: guest, reservationIds: null });
    expect(await only(bookingId)).toEqual([]);
    await db.query(`DELETE FROM refunds WHERE booking_id = $1 AND breakdown ? 'rule'`, [bookingId]);
    expect(await only(bookingId)).toMatchObject([{ refundId: null, recordedCents: 0, recalculatedCents: 900 }]);
  });

  test("names a refund that is too low, or split wrongly", async () => {
    const bookingId = await booking(POLICY_VERSION);
    await cancelRooms(deps(CHECK_IN_AT - 10 * DAY), { bookingId, actor: guest, reservationIds: null });
    const sent = (room: number, tax: number) =>
      db.query(`UPDATE refunds SET accommodation_cents = $2, tourist_tax_cents = $3, amount_cents = $2::bigint + $3::bigint WHERE booking_id = $1`, [bookingId, room, tax]);
    await sent(100, 0);
    expect(await only(bookingId)).toMatchObject([{ recordedCents: 100, recalculatedCents: 30_900 }]);
    await sent(30_900, 0);
    expect(await only(bookingId)).toMatchObject([{ recordedCents: 30_900, recalculatedCents: 30_900 }]);
  });

  test("leaves out a booking an admin changed by hand, and one bad room doesn't stop the rest", async () => {
    const [forced, broken, wrong] = [await booking(POLICY_VERSION), await booking(POLICY_VERSION), await booking(POLICY_VERSION)];
    for (const bookingId of [forced, broken, wrong]) {
      await cancelRooms(deps(CHECK_IN_AT - 10 * DAY), { bookingId, actor: guest, reservationIds: null });
    }
    await db.query(`UPDATE reservations SET cancelled_at = NULL WHERE booking_id = ANY($1::uuid[])`, [[forced, broken]]);
    await recordBookingEvent(db, { bookingId: forced, kind: "forced_uncancel", actor: ADMIN_ACTOR });
    await db.query(`DELETE FROM refunds WHERE booking_id = $1`, [wrong]);
    expect(await only(forced)).toEqual([]);
    expect(await only(broken)).toMatchObject([{ recordedCents: 30_900, recalculatedCents: null }]);
    expect(await only(wrong)).toMatchObject([{ recordedCents: 0, recalculatedCents: 30_900 }]);
  });

  test("what the next rules would refund on a new booking, next to its own", async () => {
    const since = new Date(CHECK_IN_AT - 41 * DAY);
    await booking(POLICY_VERSION, 10, CHECK_IN_AT - 50 * DAY); // before `since`
    const bookingId = await booking(POLICY_VERSION, 10);
    expect(await compareRules(db, REV3, since)).toEqual([
      // rev. 3 keeps 7 of the 9 unused nights, and the tax after a no-show. Both are free until the same hour.
      { bookingId, from: POLICY_VERSION, to: REV3, lateCancellationCents: [3000, 3000], earlyDepartureCents: [2700, 22_700], noShowCents: [3000, 0] },
    ]);
  });
});
