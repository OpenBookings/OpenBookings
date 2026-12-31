import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { Client } from "pg";
import { POLICY_VERSION, UnknownPolicyVersionError, type VatSplit } from "@openbookings/pricing";
import { loadStayAvailability } from "./availability";
import type { LifecycleDb } from "./booking-lifecycle";
import {
  attachPaymentSession,
  convertIntentToBooking,
  createBookingIntent,
  expireIntent,
  IntentNotFoundError,
  markIntentRefundedOversold,
  PaymentMismatchError,
  type IntentRoomInput,
  type IntentSnapshot,
} from "./booking-intents";
import { applyPendingMigrations, connectionString, describeWithDb, seedBooking, seedGuest, seedProperty } from "./testing/db-harness";

const CHECK_IN = "2031-11-10";
const CHECK_OUT = "2031-11-12"; // 2 nights
const NOW = new Date("2031-10-01T10:00:00Z");
/** Well after any hold made at NOW has run out. */
const LATE = new Date("2031-10-01T12:00:00Z");

/** Uneven nights in cents (€99.50 and €120). Tax: €3 × 2 adults × 2 nights = 1200 cents. */
const room = (roomId: string, ratePlanId: string): IntentRoomInput => ({
  roomId,
  ratePlanId,
  adults: 2,
  children: 0,
  infants: 1,
  cots: 1,
  extraBeds: 0,
  payAtPropertyCents: 2000,
  discount: { label: "Weekly discount", amountCents: 1000 },
  rateNights: [
    { date: "2031-11-10", priceCents: 9950 },
    { date: "2031-11-11", priceCents: 12000 },
  ],
  extraGuests: [],
  payAtPropertyLines: [{ label: "Cots", count: 1, feePerNightCents: 1000, nights: 2, amountCents: 2000 }],
  nights: [
    { date: "2031-11-10", priceCents: 9950 },
    { date: "2031-11-11", priceCents: 12000 },
  ],
  stayTotalCents: 21950,
  touristTaxCents: 1200,
  touristTaxLines: [{ label: "€3.00 per person per night", amountCents: 1200, effectiveFrom: "2026-01-01" }],
  vatSplit: null,
});

const snapshot = (rooms: IntentRoomInput[]): IntentSnapshot => ({
  roomsTotalCents: 21950 * rooms.length,
  touristTaxTotalCents: 1200 * rooms.length,
  totalCents: 23150 * rooms.length,
  commissionCents: 0,
  commissionRate: 0.1,
  commissionVatTreatment: null,
  commissionNetCents: null,
  commissionVatCents: null,
  currency: "EUR",
  rooms: rooms.map((r) => ({
    roomId: r.roomId,
    ratePlanId: r.ratePlanId,
    roomName: "Double",
    ratePlanName: "Room only",
    isRefundable: true,
    freeCancellationUntil: null,
  })),
});

describeWithDb("converting a paid booking intent", () => {
  let db: Client;
  let ids: { propertyId: string; roomId: string; ratePlanId: string };
  let guest: string;

  /** Transactions become savepoints inside the test's own transaction. */
  const lifecycleDb = (): LifecycleDb => {
    const query = (text: string, values?: unknown[]) => db.query(text, values);
    return {
      query,
      transaction: async (fn) => {
        await db.query("SAVEPOINT convert");
        try {
          const out = await fn({ query });
          await db.query("RELEASE SAVEPOINT convert");
          return out;
        } catch (error) {
          await db.query("ROLLBACK TO SAVEPOINT convert");
          throw error;
        }
      },
    };
  };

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
    await db.query(
      `INSERT INTO tourist_tax_rules (property_id, effective_from, charges) VALUES ($1, '2026-01-01', $2::jsonb)`,
      [ids.propertyId, JSON.stringify([{ kind: "fixed", amountCents: 300, perPerson: true, perNight: true, perRoom: false }])],
    );
    guest = await seedGuest(db);
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const intent = async (count = 1) => {
    const rooms = Array.from({ length: count }, () => room(ids.roomId, ids.ratePlanId));
    const result = await createBookingIntent(lifecycleDb(), {
      userId: guest,
      propertyId: ids.propertyId,
      checkIn: CHECK_IN,
      checkOut: CHECK_OUT,
      rooms,
      snapshot: snapshot(rooms),
      now: NOW,
    });
    if (!result.ok) throw new Error(`expected an intent, got ${result.error}`);
    return { intentId: result.intentId, rooms, snapshot: snapshot(rooms) };
  };

  /** What the platform charges for the intent, in cents, as its Checkout Session is made for. */
  const chargedCents = async (intentId: string) =>
    Number((await db.query(`SELECT total_cents FROM booking_intents WHERE id = $1`, [intentId])).rows[0].total_cents);

  /** A Checkout Session the platform made for the intent, on the host's account, as checkout records it. */
  const attach = async (intentId: string, sessionId = "cs_convert") =>
    attachPaymentSession(db, { intentId, sessionId, accountId: "acct_host", amountCents: await chargedCents(intentId) });

  const attached = async (intentId: string, sessionId: string) =>
    (await db.query(`SELECT 1 FROM booking_intent_payment_sessions WHERE intent_id = $1 AND session_id = $2`, [intentId, sessionId]))
      .rows.length > 0;

  /** A paid session as the webhook reports it: the platform's own unless a field says otherwise. */
  const pay = async (
    intentId: string,
    over: { sessionId?: string; accountId?: string; amountCents?: number; paymentIntentId?: string; now?: Date } = {},
  ) =>
    convertIntentToBooking(lifecycleDb(), {
      intentId,
      sessionId: over.sessionId ?? "cs_convert",
      paymentIntentId: over.paymentIntentId ?? "pi_convert",
      accountId: over.accountId ?? "acct_host",
      amountCents: over.amountCents ?? (await chargedCents(intentId)),
      now: over.now ?? NOW,
    });

  /** The platform's session, attached once while the intent is open, paid in full. */
  const convert = async (intentId: string, now = NOW, paymentIntentId = "pi_convert", sessionId = "cs_convert") => {
    if (!(await attached(intentId, sessionId))) await attach(intentId, sessionId);
    return pay(intentId, { sessionId, paymentIntentId, now });
  };

  /** Why the payment was refused; fails the test when it was not. */
  const refusal = async (payment: Promise<unknown>) => {
    const error = await payment.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(PaymentMismatchError);
    return (error as PaymentMismatchError).reason;
  };

  /** A refused payment leaves no trace: the intent still open, no booking, no charge. */
  const expectNothingWritten = async (intentId: string, paymentIntentId = "pi_convert") => {
    expect((await intentRow(intentId)).status).toBe("open");
    expect(await bookingsFor(paymentIntentId)).toHaveLength(0);
    const charges = await db.query(`SELECT count(*)::int AS n FROM transactions WHERE provider_payment_id = $1`, [paymentIntentId]);
    expect(charges.rows[0].n).toBe(0);
  };

  const intentRow = async (intentId: string) =>
    (
      await db.query(`SELECT status, booking_id, payment_reference, refund_reference FROM booking_intents WHERE id = $1`, [
        intentId,
      ])
    ).rows[0] as { status: string; booking_id: string | null; payment_reference: string | null; refund_reference: string | null };

  const bookingsFor = async (paymentIntentId: string) =>
    (await db.query(`SELECT id FROM bookings WHERE stripe_payment_intent_id = $1`, [paymentIntentId])).rows as { id: string }[];

  test("keeps the exact money split on the booking, in cents", async () => {
    const rooms = [room(ids.roomId, ids.ratePlanId), room(ids.roomId, ids.ratePlanId)];
    const snap = { ...snapshot(rooms), commissionCents: 1976 };
    const created = await createBookingIntent(lifecycleDb(), {
      userId: guest,
      propertyId: ids.propertyId,
      checkIn: CHECK_IN,
      checkOut: CHECK_OUT,
      rooms,
      snapshot: snap,
      now: NOW,
    });
    if (!created.ok) throw new Error(`expected an intent, got ${created.error}`);
    const result = await convert(created.intentId);
    if (result.outcome !== "confirmed") throw new Error(`expected confirmed, got ${result.outcome}`);

    const booking = (
      await db.query(
        `SELECT rooms_total_cents, tourist_tax_cents, total_cents, commission_cents FROM bookings WHERE id = $1`,
        [result.bookingId],
      )
    ).rows[0];
    // 2 × €219.50 rooms and 2 × €12 tax, straight from the snapshot's cents.
    expect(Number(booking.rooms_total_cents)).toBe(43900);
    expect(Number(booking.tourist_tax_cents)).toBe(2400);
    expect(Number(booking.total_cents)).toBe(46300);
    expect(Number(booking.commission_cents)).toBe(1976);
  });

  test("convertIntentToBooking copies vat_split to the reservation unchanged", async () => {
    const vatSplit: VatSplit = {
      nights: [
        {
          date: "2031-11-10",
          room: { grossCents: 8150, rate: 9, vatCents: 673 },
          breakfast: { grossCents: 1800, rate: 9, vatCents: 149 },
        },
        { date: "2031-11-11", room: { grossCents: 12000, rate: 9, vatCents: 991 }, breakfast: null },
      ],
      totals: [{ part: "accommodation", grossCents: 20150, rate: 9, vatCents: 1664 }],
      breakfastValueMissing: false,
    };
    const rooms = [{ ...room(ids.roomId, ids.ratePlanId), vatSplit }];
    const created = await createBookingIntent(lifecycleDb(), {
      userId: guest,
      propertyId: ids.propertyId,
      checkIn: CHECK_IN,
      checkOut: CHECK_OUT,
      rooms,
      snapshot: snapshot(rooms),
      now: NOW,
    });
    if (!created.ok) throw new Error(`expected an intent, got ${created.error}`);
    const result = await convert(created.intentId);
    if (result.outcome !== "confirmed") throw new Error(`expected confirmed, got ${result.outcome}`);
    const { rows } = await db.query(`SELECT vat_split FROM reservations WHERE booking_id = $1`, [result.bookingId]);
    expect(rows[0].vat_split).toEqual(vatSplit);
    // And the intent read back carries it too.
    const { rows: ir } = await db.query(`SELECT vat_split FROM booking_intent_rooms WHERE intent_id = $1`, [created.intentId]);
    expect(ir[0].vat_split).toEqual(vatSplit);
  });

  test("the booking keeps the commission split the intent recorded", async () => {
    const rooms = [room(ids.roomId, ids.ratePlanId)];
    const snap: IntentSnapshot = {
      ...snapshot(rooms),
      commissionCents: 1080,
      commissionRate: 0.05,
      commissionVatTreatment: "NL_DOMESTIC",
      commissionNetCents: 893,
      commissionVatCents: 187,
    };
    const created = await createBookingIntent(lifecycleDb(), {
      userId: guest,
      propertyId: ids.propertyId,
      checkIn: CHECK_IN,
      checkOut: CHECK_OUT,
      rooms,
      snapshot: snap,
      now: NOW,
    });
    if (!created.ok) throw new Error(`expected an intent, got ${created.error}`);
    const result = await convert(created.intentId);
    if (result.outcome !== "confirmed") throw new Error(`expected confirmed, got ${result.outcome}`);
    const b = (
      await db.query(
        `SELECT commission_rate, commission_vat_treatment, commission_net_cents, commission_vat_cents FROM bookings WHERE id = $1`,
        [result.bookingId],
      )
    ).rows[0];
    expect(Number(b.commission_rate)).toBe(0.05);
    expect(b.commission_vat_treatment).toBe("NL_DOMESTIC");
    expect(Number(b.commission_net_cents)).toBe(893);
    expect(Number(b.commission_vat_cents)).toBe(187);
  });

  test("an intent from before the split existed converts with NULL split columns", async () => {
    const rooms = [room(ids.roomId, ids.ratePlanId)];
    const { commissionRate, commissionVatTreatment, commissionNetCents, commissionVatCents, ...legacy } = snapshot(rooms);
    void commissionRate; void commissionVatTreatment; void commissionNetCents; void commissionVatCents;
    const created = await createBookingIntent(lifecycleDb(), {
      userId: guest,
      propertyId: ids.propertyId,
      checkIn: CHECK_IN,
      checkOut: CHECK_OUT,
      rooms,
      snapshot: legacy as IntentSnapshot,
      now: NOW,
    });
    if (!created.ok) throw new Error(`expected an intent, got ${created.error}`);
    const result = await convert(created.intentId);
    if (result.outcome !== "confirmed") throw new Error(`expected confirmed, got ${result.outcome}`);
    const b = (
      await db.query(
        `SELECT commission_rate, commission_vat_treatment, commission_net_cents, commission_vat_cents FROM bookings WHERE id = $1`,
        [result.bookingId],
      )
    ).rows[0];
    expect(b).toEqual({ commission_rate: null, commission_vat_treatment: null, commission_net_cents: null, commission_vat_cents: null });
  });

  describe("the rules and texts the guest was shown", () => {
    const held = async (versions: Partial<IntentSnapshot>) => {
      const rooms = [room(ids.roomId, ids.ratePlanId), room(ids.roomId, ids.ratePlanId)];
      const created = await createBookingIntent(lifecycleDb(), {
        userId: guest,
        propertyId: ids.propertyId,
        checkIn: CHECK_IN,
        checkOut: CHECK_OUT,
        rooms,
        snapshot: { ...snapshot(rooms), ...versions },
        now: NOW,
      });
      if (!created.ok) throw new Error(`expected an intent, got ${created.error}`);
      return created.intentId;
    };
    const stored = async (intentId: string) => {
      const result = await convert(intentId);
      if (result.outcome !== "confirmed") throw new Error(`expected confirmed, got ${result.outcome}`);
      const { rows } = await db.query(
        `SELECT b.terms_version, b.host_agreement_version, array_agg(res.policy_version) AS policy_versions
         FROM bookings b JOIN reservations res ON res.booking_id = b.id WHERE b.id = $1 GROUP BY b.id`,
        [result.bookingId],
      );
      return rows[0];
    };

    test("are kept from the hold, also when they changed while the guest was paying", async () => {
      const rev3 = "annex-b-2026-10-30-rev3";
      const intentId = await held({ policyVersion: rev3, termsVersion: "2026-12-12", hostAgreementVersion: "1.9" });
      expect(await stored(intentId)).toEqual({ terms_version: "2026-12-12", host_agreement_version: "1.9", policy_versions: [rev3, rev3] });
    });

    test("a hold from before they were kept gets the current rules, and no guess at the texts", async () => {
      expect(await stored(await held({}))).toEqual({
        terms_version: null,
        host_agreement_version: null,
        policy_versions: [POLICY_VERSION, POLICY_VERSION],
      });
    });

    test("rules this release doesn't know stop the conversion, and no booking is left behind", async () => {
      const intentId = await held({ policyVersion: "annex-b-2099-rev9" });
      expect(await convert(intentId).catch((e) => e)).toBeInstanceOf(UnknownPolicyVersionError);
      expect((await db.query(`SELECT 1 FROM bookings WHERE user_id = $1`, [guest])).rows).toEqual([]);
      expect((await db.query(`SELECT status FROM booking_intents WHERE id = $1`, [intentId])).rows).toEqual([{ status: "open" }]);
    });
  });

  test("confirms a two-room intent", async () => {
    const { intentId, rooms, snapshot: snap } = await intent(2);
    const result = await convert(intentId);
    if (result.outcome !== "confirmed") throw new Error(`expected confirmed, got ${result.outcome}`);
    expect(result.firstTime).toBe(true);

    const booking = (
      await db.query(
        `SELECT hotel_id, user_id, check_in_date::text AS check_in, check_out_date::text AS check_out, status,
                confirmed_at, rooms_total_cents, tourist_tax_cents, total_cents, currency, stripe_payment_intent_id
         FROM bookings WHERE id = $1`,
        [result.bookingId],
      )
    ).rows[0];
    expect(booking).toMatchObject({
      hotel_id: ids.propertyId,
      user_id: guest,
      check_in: CHECK_IN,
      check_out: CHECK_OUT,
      status: "confirmed",
      currency: "EUR",
      stripe_payment_intent_id: "pi_convert",
    });
    expect((booking.confirmed_at as Date).getTime()).toBe(NOW.getTime());
    expect(Number(booking.rooms_total_cents)).toBe(snap.roomsTotalCents);
    expect(Number(booking.tourist_tax_cents)).toBe(snap.touristTaxTotalCents);
    expect(Number(booking.total_cents)).toBe(snap.totalCents);

    const reservations = (
      await db.query(
        `SELECT room_id, rate_plan_id, adults, children, infants, cots, extra_beds, pay_at_property_cents, total_nights,
                price_per_night_cents, total_cents, tourist_tax_cents, tourist_tax_lines, cancellation_tier, nights
         FROM reservations WHERE booking_id = $1`,
        [result.bookingId],
      )
    ).rows;
    expect(reservations).toHaveLength(2);
    for (const r of reservations) {
      expect(r).toMatchObject({
        room_id: ids.roomId,
        rate_plan_id: ids.ratePlanId,
        adults: 2,
        children: 0,
        infants: 1,
        cots: 1,
        extra_beds: 0,
        total_nights: 2,
      });
      // Paid at the hotel: kept apart from what was charged.
      expect(Number(r.pay_at_property_cents)).toBe(2000);
      // 21950 over 2 nights is 10975 exactly; the total is the nights' cents, never rounded to euros.
      expect(Number(r.price_per_night_cents)).toBe(10975);
      expect(Number(r.total_cents)).toBe(21950);
      expect(Number(r.tourist_tax_cents)).toBe(1200);
      expect(r.tourist_tax_lines).toEqual(rooms[0].touristTaxLines);
      expect(r.cancellation_tier).not.toBeNull();
      expect(r.nights).toEqual([
        { date: "2031-11-10", priceCents: 9950, touristTaxCents: 600 },
        { date: "2031-11-11", priceCents: 12000, touristTaxCents: 600 },
      ]);
    }

    const events = (await db.query(`SELECT kind, actor_kind, data FROM booking_events WHERE booking_id = $1`, [result.bookingId]))
      .rows;
    expect(events).toEqual([
      {
        kind: "confirmed",
        actor_kind: "system",
        data: { intentId, paymentIntentId: "pi_convert", amountCents: 46300, snapshotTotalCents: 46300 },
      },
    ]);

    const charges = (
      await db.query(
        `SELECT type, provider, provider_payment_id, amount_cents, currency, status, metadata FROM transactions WHERE booking_id = $1`,
        [result.bookingId],
      )
    ).rows;
    expect(charges).toHaveLength(1);
    expect(charges[0]).toMatchObject({
      type: "charge",
      provider: "stripe",
      provider_payment_id: "pi_convert",
      currency: "EUR",
      status: "succeeded",
      metadata: { amountCents: 46300 },
    });
    expect(Number(charges[0].amount_cents)).toBe(46300);

    expect(await intentRow(intentId)).toMatchObject({ status: "paid", booking_id: result.bookingId, payment_reference: "pi_convert" });
    // The rooms are booked now, not held: counted once.
    const nights = (await loadStayAvailability(db, { propertyId: ids.propertyId, checkIn: CHECK_IN, checkOut: CHECK_OUT, now: NOW }))[0]
      .nights;
    expect(nights.map((n) => [n.booked, n.held])).toEqual([
      [2, 0],
      [2, 0],
    ]);
  });

  test("convert is idempotent", async () => {
    const { intentId } = await intent();
    const first = await convert(intentId);
    const second = await convert(intentId);
    expect(first.outcome).toBe("confirmed");
    expect(first).toMatchObject({ firstTime: true, paymentReference: "pi_convert" });
    expect(second).toEqual({
      outcome: "confirmed",
      bookingId: (first as { bookingId: string }).bookingId,
      firstTime: false,
      paymentReference: "pi_convert",
    });
    expect(await bookingsFor("pi_convert")).toHaveLength(1);
    expect((await db.query(`SELECT count(*)::int AS n FROM transactions WHERE provider_payment_id = 'pi_convert'`)).rows[0].n).toBe(1);
  });

  test("the booking keeps the cancellation tier shown at hold time, not one the host set while the guest paid", async () => {
    const rooms = [room(ids.roomId, ids.ratePlanId)];
    const shown = snapshot(rooms);
    shown.rooms = shown.rooms.map((r) => ({ ...r, cancellationTier: "flex" as const }));
    const created = await createBookingIntent(lifecycleDb(), {
      userId: guest,
      propertyId: ids.propertyId,
      checkIn: CHECK_IN,
      checkOut: CHECK_OUT,
      rooms,
      snapshot: shown,
      now: NOW,
    });
    if (!created.ok) throw new Error(`expected an intent, got ${created.error}`);
    await db.query(`UPDATE properties SET cancellation_tier = 'standard' WHERE id = $1`, [ids.propertyId]);
    await db.query(`UPDATE rate_plans SET is_refundable = false WHERE id = $1`, [ids.ratePlanId]);

    const result = await convert(created.intentId);
    const bookingId = (result as { bookingId: string }).bookingId;
    const tiers = (await db.query(`SELECT cancellation_tier FROM reservations WHERE booking_id = $1`, [bookingId])).rows;
    expect(tiers).toEqual([{ cancellation_tier: "flex" }]);
  });

  test("late payment on a free room confirms", async () => {
    const { intentId } = await intent();
    await attach(intentId);
    await expireIntent(db, { intentId, now: NOW, force: true });
    const result = await convert(intentId, LATE);
    expect(result).toMatchObject({ outcome: "confirmed", firstTime: true });
    expect((await intentRow(intentId)).status).toBe("paid");
  });

  test("late payment on a taken room is oversold", async () => {
    await db.query(`UPDATE rooms SET total_units = 1 WHERE id = $1`, [ids.roomId]);
    const { intentId } = await intent();
    await attach(intentId);
    await expireIntent(db, { intentId, now: NOW, force: true });
    const other = await seedBooking(db, ids, { checkIn: CHECK_IN, nights: 2 });
    await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [other.bookingId]);

    const oversold = {
      outcome: "oversold" as const,
      paymentIntentId: "pi_convert",
      accountId: "acct_host",
      amountCents: 23150,
    };
    expect(await convert(intentId, LATE)).toEqual({ ...oversold, firstTime: true });
    expect(await bookingsFor("pi_convert")).toHaveLength(0);
    expect(await intentRow(intentId)).toMatchObject({ status: "oversold", booking_id: null, payment_reference: "pi_convert" });

    expect(await convert(intentId, LATE)).toEqual({ ...oversold, firstTime: false });
    expect(await bookingsFor("pi_convert")).toHaveLength(0);
  });

  test("a payment that lands after the guest deleted their account makes no booking and is refunded", async () => {
    const { intentId } = await intent();
    await attach(intentId);
    // What account deletion left (0065): the open checkout now belongs to a tombstone.
    await db.query(`UPDATE "user" SET deleted_at = now() WHERE id = $1`, [guest]);

    const result = await convert(intentId);

    expect(result).toMatchObject({ outcome: "oversold", firstTime: true, paymentIntentId: "pi_convert" });
    expect(await bookingsFor("pi_convert")).toHaveLength(0);
    expect(await intentRow(intentId)).toMatchObject({ status: "oversold", booking_id: null, payment_reference: "pi_convert" });
  });

  test("expire after paid is a no-op", async () => {
    const { intentId } = await intent();
    await convert(intentId);
    expect(await expireIntent(db, { intentId, now: LATE, force: true })).toBeNull();
    expect((await intentRow(intentId)).status).toBe("paid");
  });

  test("markIntentRefundedOversold", async () => {
    await db.query(`UPDATE rooms SET total_units = 1 WHERE id = $1`, [ids.roomId]);
    const { intentId } = await intent();
    await attach(intentId);
    await expireIntent(db, { intentId, now: NOW, force: true });
    const other = await seedBooking(db, ids, { checkIn: CHECK_IN, nights: 2 });
    await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [other.bookingId]);
    await convert(intentId, LATE);

    expect(await markIntentRefundedOversold(db, { intentId, refundId: "re_1" })).toBe(true);
    expect(await intentRow(intentId)).toMatchObject({ status: "refunded_oversold", refund_reference: "re_1" });
    expect(await markIntentRefundedOversold(db, { intentId, refundId: "re_2" })).toBe(false);
    expect((await intentRow(intentId)).refund_reference).toBe("re_1");
    // Refunded and redelivered: still oversold, never a booking.
    expect(await convert(intentId, LATE)).toMatchObject({ outcome: "oversold", firstTime: false });
  });

  test("markIntentRefundedOversold leaves a paid intent alone", async () => {
    const { intentId } = await intent();
    await convert(intentId);
    expect(await markIntentRefundedOversold(db, { intentId, refundId: "re_1" })).toBe(false);
    expect(await intentRow(intentId)).toMatchObject({ status: "paid", refund_reference: null });
  });

  test("a second payment for a paid intent gets the stored reference back", async () => {
    const { intentId } = await intent();
    // Two platform sessions (a second tab), both paid.
    await attach(intentId);
    await attach(intentId, "cs_second");
    const first = await convert(intentId);
    const second = await convert(intentId, NOW, "pi_second", "cs_second");
    expect(second).toEqual({
      outcome: "confirmed",
      bookingId: (first as { bookingId: string }).bookingId,
      firstTime: false,
      paymentReference: "pi_convert",
    });
    expect(await bookingsFor("pi_second")).toHaveLength(0);
    expect((await intentRow(intentId)).payment_reference).toBe("pi_convert");
  });

  test("a second payment for an oversold intent gets the stored reference back", async () => {
    await db.query(`UPDATE rooms SET total_units = 1 WHERE id = $1`, [ids.roomId]);
    const { intentId } = await intent();
    await attach(intentId);
    await attach(intentId, "cs_second");
    await expireIntent(db, { intentId, now: NOW, force: true });
    const other = await seedBooking(db, ids, { checkIn: CHECK_IN, nights: 2 });
    await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [other.bookingId]);
    await convert(intentId, LATE);

    expect(await convert(intentId, LATE, "pi_second", "cs_second")).toMatchObject({
      outcome: "oversold",
      firstTime: false,
      paymentIntentId: "pi_convert",
    });
    expect((await intentRow(intentId)).payment_reference).toBe("pi_convert");
  });

  test("an unknown or malformed intent id is IntentNotFoundError", async () => {
    await expect(pay(crypto.randomUUID(), { amountCents: 23150 })).rejects.toBeInstanceOf(IntentNotFoundError);
    await expect(pay("not-a-uuid", { amountCents: 23150 })).rejects.toBeInstanceOf(IntentNotFoundError);
  });

  test("a paid session on another connected account is refused", async () => {
    const { intentId } = await intent();
    await attach(intentId);
    expect(await refusal(pay(intentId, { accountId: "acct_other" }))).toBe("account");
    await expectNothingWritten(intentId);
  });

  test("a session the platform did not create is refused", async () => {
    const { intentId } = await intent();
    await attach(intentId);
    expect(await refusal(pay(intentId, { sessionId: "cs_foreign" }))).toBe("session");
    await expectNothingWritten(intentId);
  });

  test("a lower amount on the platform's session is refused", async () => {
    const { intentId } = await intent();
    await attach(intentId);
    expect(await refusal(pay(intentId, { amountCents: (await chargedCents(intentId)) - 1 }))).toBe("amount");
    await expectNothingWritten(intentId);
  });

  test("a replaced platform session paid late is still recognised", async () => {
    const { intentId } = await intent();
    await attach(intentId, "cs_a");
    await attach(intentId, "cs_b"); // the guest came back; cs_a's bank debit clears later
    expect(await pay(intentId, { sessionId: "cs_a" })).toMatchObject({ outcome: "confirmed", firstTime: true });
    expect((await intentRow(intentId)).status).toBe("paid");
  });

  test("a foreign session on an already paid intent is refused, not treated as a duplicate", async () => {
    const { intentId } = await intent();
    await convert(intentId);
    expect(await refusal(pay(intentId, { sessionId: "cs_foreign", paymentIntentId: "pi_foreign" }))).toBe("session");
    expect(await bookingsFor("pi_foreign")).toHaveLength(0);
    expect((await intentRow(intentId)).payment_reference).toBe("pi_convert");
  });

  test("the reservation keeps the tourist tax the guest was charged when the rules change before payment", async () => {
    const { intentId } = await intent();
    // €5 pp/pn now: the current rules would say €20 for the room, the guest paid €12.
    await db.query(`UPDATE tourist_tax_rules SET charges = $2::jsonb WHERE property_id = $1`, [
      ids.propertyId,
      JSON.stringify([{ kind: "fixed", amountCents: 500, perPerson: true, perNight: true, perRoom: false }]),
    ]);
    const result = await convert(intentId, LATE);
    if (result.outcome !== "confirmed") throw new Error(`expected confirmed, got ${result.outcome}`);

    const res = (
      await db.query(`SELECT tourist_tax_cents::int AS tax, nights FROM reservations WHERE booking_id = $1`, [result.bookingId])
    ).rows[0] as { tax: number; nights: { touristTaxCents: number }[] };
    expect(res.tax).toBe(1200);
    expect(res.nights.map((n) => n.touristTaxCents)).toEqual([600, 600]);
  });

  /** One room whose snapshot total is 38650 cents (€386.50): nights 18650 + 18800, tax 1200. */
  const intentAt38650 = async () => {
    const rooms: IntentRoomInput[] = [
      {
        ...room(ids.roomId, ids.ratePlanId),
        rateNights: [
          { date: "2031-11-10", priceCents: 18650 },
          { date: "2031-11-11", priceCents: 18800 },
        ],
        nights: [
          { date: "2031-11-10", priceCents: 18650 },
          { date: "2031-11-11", priceCents: 18800 },
        ],
        stayTotalCents: 37450,
      },
    ];
    const snap: IntentSnapshot = { ...snapshot(rooms), roomsTotalCents: 37450, touristTaxTotalCents: 1200, totalCents: 38650 };
    const created = await createBookingIntent(lifecycleDb(), {
      userId: guest,
      propertyId: ids.propertyId,
      checkIn: CHECK_IN,
      checkOut: CHECK_OUT,
      rooms,
      snapshot: snap,
      now: NOW,
    });
    if (!created.ok) throw new Error(`expected an intent, got ${created.error}`);
    return created.intentId;
  };

  test("a snapshot of 38650 cents confirms against a Stripe amount_total of 38650", async () => {
    const intentId = await intentAt38650();
    expect(await chargedCents(intentId)).toBe(38650);
    await attachPaymentSession(db, { intentId, sessionId: "cs_convert", accountId: "acct_host", amountCents: 38650 });
    const result = await pay(intentId, { amountCents: 38650 });
    if (result.outcome !== "confirmed") throw new Error(`expected confirmed, got ${result.outcome}`);
    const booking = (
      await db.query(`SELECT rooms_total_cents, tourist_tax_cents, total_cents FROM bookings WHERE id = $1`, [result.bookingId])
    ).rows[0];
    expect([booking.rooms_total_cents, booking.tourist_tax_cents, booking.total_cents].map(Number)).toEqual([37450, 1200, 38650]);
  });

  test("a payment of 38651 on a 38650 session is refused", async () => {
    const intentId = await intentAt38650();
    await attachPaymentSession(db, { intentId, sessionId: "cs_convert", accountId: "acct_host", amountCents: 38650 });
    expect(await refusal(pay(intentId, { amountCents: 38651 }))).toBe("amount");
    await expectNothingWritten(intentId);
  });

  test("a session made for 38651 against a 38650 snapshot is refused, even paid in full", async () => {
    const intentId = await intentAt38650();
    await attachPaymentSession(db, { intentId, sessionId: "cs_convert", accountId: "acct_host", amountCents: 38651 });
    expect(await refusal(pay(intentId, { amountCents: 38651 }))).toBe("amount");
    await expectNothingWritten(intentId);
  });
});
