/**
 * The checkout summary of a booking intent. Every test runs in a transaction
 * that is rolled back; skipped locally without DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { createBookingIntent, type IntentRoomInput, type IntentSnapshot } from "@openbookings/db";
import type { LifecycleDb } from "@openbookings/db/booking-lifecycle";
import {
  applyPendingMigrations,
  connectionString,
  describeWithDb,
  seedGuest,
  seedProperty,
} from "@openbookings/db/testing";
import { BookingNotFoundError, getBookingSummary, totalCents } from "./booking";

const CHECK_IN = "2031-11-10";
const CHECK_OUT = "2031-11-12"; // 2 nights
const NOW = new Date("2031-10-01T10:00:00Z");
const NIGHTS = ["2031-11-10", "2031-11-11"];

/** `createBookingIntent`'s transaction as a savepoint inside the test's own. */
function savepointDb(client: Client): LifecycleDb {
  const query = (text: string, values?: unknown[]) => client.query(text, values);
  return {
    query,
    transaction: async (fn) => {
      await client.query("SAVEPOINT intent");
      try {
        const out = await fn({ query });
        await client.query("RELEASE SAVEPOINT intent");
        return out;
      } catch (error) {
        await client.query("ROLLBACK TO SAVEPOINT intent");
        throw error;
      }
    },
  };
}

describeWithDb("checkout summary of a booking intent", () => {
  let db: Client;
  let ids: { propertyId: string; roomId: string; ratePlanId: string };
  let suiteId: string;
  let nrPlanId: string;
  let guest: string;
  const fallback = process.env.STRIPE_CONNECT_ACCOUNT_ID;
  const feeFlag = process.env.STRIPE_APPLICATION_FEE_ENABLED;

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
    const suite = await db.query(
      `INSERT INTO rooms (property_id, name, room_type, bed_type, size_sqm, base_occupancy, max_adults, total_units, is_active)
       VALUES ($1, 'Garden', 'Suite', 'King', 32, 2, 2, 3, true) RETURNING id`,
      [ids.propertyId],
    );
    suiteId = (suite.rows[0] as { id: string }).id;
    const nr = await db.query(
      `INSERT INTO rate_plans (room_id, name, bar_cents, is_refundable, is_active)
       VALUES ($1, 'Non-refundable', 14000, false, true) RETURNING id`,
      [suiteId],
    );
    nrPlanId = (nr.rows[0] as { id: string }).id;
    await db.query(`INSERT INTO room_images (room_id, url, sort_order) VALUES ($1, 'https://img.test/garden.jpg', 0)`, [
      suiteId,
    ]);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
    if (fallback === undefined) delete process.env.STRIPE_CONNECT_ACCOUNT_ID;
    else process.env.STRIPE_CONNECT_ACCOUNT_ID = fallback;
    if (feeFlag === undefined) delete process.env.STRIPE_APPLICATION_FEE_ENABLED;
    else process.env.STRIPE_APPLICATION_FEE_ENABLED = feeFlag;
  });

  /** `priceCents` a night and `taxCents` of tourist tax for the stay. */
  const room = (roomId: string, ratePlanId: string, priceCents: number, taxCents: number): IntentRoomInput => ({
    roomId,
    ratePlanId,
    adults: 2,
    children: 0,
    infants: 0,
    cots: 0,
    extraBeds: 0,
    payAtPropertyCents: 0,
    discount: null,
    rateNights: NIGHTS.map((date) => ({ date, priceCents })),
    extraGuests: [],
    payAtPropertyLines: [],
    nights: NIGHTS.map((date) => ({ date, priceCents })),
    stayTotalCents: priceCents * NIGHTS.length,
    touristTaxCents: taxCents,
    touristTaxLines: [{ label: "€3.25 per person per night", amountCents: taxCents, effectiveFrom: "2031-01-01" }],
    vatSplit: null,
  });

  /** A Double on "Room only" and a Garden Suite on "Non-refundable", in that order. */
  async function twoRoomIntent(userId = guest, commissionCents = 0): Promise<{ intentId: string; snapshot: IntentSnapshot }> {
    const rooms = [room(ids.roomId, ids.ratePlanId, 10000, 1300), room(suiteId, nrPlanId, 14000, 1300)];
    const snapshot: IntentSnapshot = {
      roomsTotalCents: 48000,
      touristTaxTotalCents: 2600,
      totalCents: 50600,
      commissionCents,
      commissionRate: 0.1,
      commissionVatTreatment: null,
      commissionNetCents: null,
      commissionVatCents: null,
      currency: "EUR",
      rooms: [
        { roomId: ids.roomId, ratePlanId: ids.ratePlanId, roomName: "Double", ratePlanName: "Room only", isRefundable: true, freeCancellationUntil: null },
        { roomId: suiteId, ratePlanId: nrPlanId, roomName: "Garden", ratePlanName: "Non-refundable", isRefundable: false, freeCancellationUntil: null },
      ],
    };
    const created = await createBookingIntent(savepointDb(db), {
      userId,
      propertyId: ids.propertyId,
      checkIn: CHECK_IN,
      checkOut: CHECK_OUT,
      rooms,
      snapshot,
      now: NOW,
    });
    if (!created.ok) throw new Error(`intent not created: ${created.roomIds.join(", ")}`);
    return { intentId: created.intentId, snapshot };
  }

  const summary = (intentId: string, userId = guest, testing = false) =>
    getBookingSummary({ intentId, userId, testing }, db);

  test("another guest's intent is not found", async () => {
    const { intentId } = await twoRoomIntent();
    const stranger = await seedGuest(db);
    await expect(summary(intentId, stranger)).rejects.toBeInstanceOf(BookingNotFoundError);
  });

  test("a two-room intent lists both rooms and charges exactly the snapshot total", async () => {
    const { intentId, snapshot } = await twoRoomIntent();
    const s = await summary(intentId);

    expect(s.intentId).toBe(intentId);
    expect(s.status).toBe("open");
    expect(s.rooms.length).toBe(2);
    expect(s.rooms.map((r) => [r.roomName, r.roomType, r.ratePlanName, r.isRefundable, r.nights, r.stayTotalCents])).toEqual([
      ["Double", null, "Room only", true, 2, 20000],
      ["Garden", "Suite", "Non-refundable", false, 2, 28000],
    ]);
    expect(s.rooms[1]).toMatchObject({ bedType: "King", sizeSqm: 32, roomImageUrl: "https://img.test/garden.jpg" });
    expect(s.rooms[0]!.cancellation.requiresNonRefundableConsent).toBe(false);
    expect(s.rooms[1]!.cancellation.requiresNonRefundableConsent).toBe(true);
    expect(s.nights).toBe(2);
    expect(s.lines.length).toBe(4);
    expect(totalCents(s.lines)).toBe(snapshot.totalCents);
    expect(s.intentTotalCents).toBe(50600);
    expect(s.touristTaxTotalCents).toBe(2600);
    expect(s.currency).toBe("eur");
  });

  test("the cancellation terms are the ones held on the intent, not the host's current ones", async () => {
    const rooms = [room(ids.roomId, ids.ratePlanId, 10000, 1300)];
    const snapshot: IntentSnapshot = {
      roomsTotalCents: 20000,
      touristTaxTotalCents: 1300,
      totalCents: 21300,
      commissionCents: 0,
      commissionRate: 0.1,
      commissionVatTreatment: null,
      commissionNetCents: null,
      commissionVatCents: null,
      currency: "EUR",
      policyVersion: "annex-b-2026-10-30-rev3",
      termsVersion: "2026-12-12",
      rooms: [
        {
          roomId: ids.roomId,
          ratePlanId: ids.ratePlanId,
          roomName: "Double",
          ratePlanName: "Room only",
          isRefundable: true,
          cancellationTier: "standard",
          freeCancellationUntil: null,
        },
      ],
    };
    const created = await createBookingIntent(savepointDb(db), {
      userId: guest,
      propertyId: ids.propertyId,
      checkIn: CHECK_IN,
      checkOut: CHECK_OUT,
      rooms,
      snapshot,
      now: NOW,
    });
    if (!created.ok) throw new Error("intent not created");
    // After the hold the host moves to Flex and makes the rate non-refundable.
    await db.query(`UPDATE properties SET cancellation_tier = 'flex' WHERE id = $1`, [ids.propertyId]);
    await db.query(`UPDATE rate_plans SET is_refundable = false WHERE id = $1`, [ids.ratePlanId]);

    const s = await summary(created.intentId);
    expect(s.rooms[0]!.isRefundable).toBe(true);
    expect(s.rooms[0]!.cancellation.cancellationTier).toBe("standard");
    // Held under rev. 3 and older Terms, so those are the ones read while paying.
    expect(s.termsHref).toBe("/legal/en/terms/v/2026-12-12");
    expect(s.rooms[0]!.cancellation.policyLines).toContain("If you don't show up, nothing is refunded, tourist tax included.");
    expect(s.rooms[0]!.cancellation.requiresNonRefundableConsent).toBe(false);
  });

  test("an intent held before the tier was kept reads the property's tier", async () => {
    await db.query(`UPDATE properties SET cancellation_tier = 'standard' WHERE id = $1`, [ids.propertyId]);
    const { intentId } = await twoRoomIntent();
    const s = await summary(intentId);
    expect(s.termsHref).toBe("/legal/en/terms");
    expect(s.rooms[0]!.cancellation.cancellationTier).toBe("standard");
    expect(s.rooms[1]!.cancellation.cancellationTier).toBe("non_refundable");
  });

  test("getBookingSummary returns includesBreakfast and the breakdown per room", async () => {
    await db.query(`UPDATE rate_plans SET includes_breakfast = true WHERE id = $1`, [nrPlanId]);
    const extra = {
      ...room(suiteId, nrPlanId, 14000, 1300),
      adults: 3,
      infants: 1,
      cots: 1,
      extraBeds: 1,
      payAtPropertyCents: 7000,
      discount: { label: "Weekly discount", amountCents: 2800 },
      rateNights: NIGHTS.map((date) => ({ date, priceCents: 15000 })),
      extraGuests: [{ kind: "adult" as const, count: 1, perNightCents: 1000, nights: 2, amountCents: 2000 }],
      payAtPropertyLines: [{ label: "Cots" as const, count: 1, feePerNightCents: 1000, nights: 2, amountCents: 2000 }],
    };
    const rooms = [room(ids.roomId, ids.ratePlanId, 10000, 1300), extra];
    const created = await createBookingIntent(savepointDb(db), {
      userId: guest,
      propertyId: ids.propertyId,
      checkIn: CHECK_IN,
      checkOut: CHECK_OUT,
      rooms,
      snapshot: {
        roomsTotalCents: 48000,
        touristTaxTotalCents: 2600,
        totalCents: 50600,
        commissionCents: 0,
        commissionRate: 0.1,
        commissionVatTreatment: null,
        commissionNetCents: null,
        commissionVatCents: null,
        currency: "EUR",
        rooms: [],
      },
      now: NOW,
    });
    if (!created.ok) throw new Error("intent not created");
    const s = await summary(created.intentId);
    expect(s.rooms[0]).toMatchObject({ includesBreakfast: false, rateNights: rooms[0]!.rateNights, discount: null, payAtPropertyCents: 0 });
    expect(s.rooms[1]).toMatchObject({
      includesBreakfast: true,
      infants: 1,
      cots: 1,
      extraBeds: 1,
      payAtPropertyCents: 7000,
      discount: { label: "Weekly discount", amountCents: 2800 },
      rateNights: extra.rateNights,
      extraGuests: extra.extraGuests,
      payAtPropertyLines: extra.payAtPropertyLines,
      touristTaxLines: extra.touristTaxLines,
    });
  });

  test("the fee is the commission the intent recorded, not one from today's rate", async () => {
    // 4.5% of the €480 stay when the rooms were held; the host's rate has changed since.
    const { intentId } = await twoRoomIntent(guest, 2160);
    await db.query(`UPDATE properties SET commission_rate = 0.12 WHERE id = $1`, [ids.propertyId]);
    process.env.STRIPE_APPLICATION_FEE_ENABLED = "true";
    expect((await summary(intentId)).platformFeeCents).toBe(2160);
    process.env.STRIPE_APPLICATION_FEE_ENABLED = "false";
    expect((await summary(intentId)).platformFeeCents).toBe(0);
  });

  test("the host's own connected account is the one charged", async () => {
    await db.query(`UPDATE properties SET stripe_account_id = 'acct_host_own' WHERE id = $1`, [ids.propertyId]);
    process.env.STRIPE_CONNECT_ACCOUNT_ID = "acct_dev_fallback";
    const { intentId } = await twoRoomIntent();
    expect((await summary(intentId)).stripeAccountId).toBe("acct_host_own");
  });

  test("a demo hotel without an account gets the development fallback account in testing mode", async () => {
    await db.query(`UPDATE properties SET is_demo = true, stripe_account_id = NULL WHERE id = $1`, [ids.propertyId]);
    process.env.STRIPE_CONNECT_ACCOUNT_ID = "acct_dev_fallback";
    const { intentId } = await twoRoomIntent();
    expect(process.env.NODE_ENV).not.toBe("production");
    expect((await summary(intentId, guest, true)).stripeAccountId).toBe("acct_dev_fallback");
  });

  test("a demo hotel's intent is not found outside testing mode", async () => {
    await db.query(`UPDATE properties SET is_demo = true WHERE id = $1`, [ids.propertyId]);
    const { intentId } = await twoRoomIntent();
    await expect(summary(intentId, guest, false)).rejects.toBeInstanceOf(BookingNotFoundError);
  });
});
