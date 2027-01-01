import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Client } from "pg";
import { loadBookingEvents, type BookingEventKind } from "../booking-events";
import { parseEuroInput } from "@openbookings/pricing/money";
import { confirmBookingPolicy } from "../reservation-policy";
import { applyPendingMigrations, connectionString, describeWithDb, seedBooking, seedProperty } from "../testing/db-harness";
import {
  cancelRooms,
  issueGoodwillRefund,
  loadBookingState,
  markCheckedIn,
  markNoShow,
  previewRefund,
  recordEarlyDeparture,
  retryRefunds,
  settle,
  type LifecycleDb,
  type LifecycleDeps,
  type LifecycleResult,
  type RefundFn,
  type Situation,
} from "./index";

const DAY = 86_400_000;
/** Flex, check-in 2031-11-10 15:00 Amsterdam; "now" is ten days before. */
const CHECK_IN = "2031-11-10";
const CHECK_IN_AT = Date.parse("2031-11-10T14:00:00Z");
const TEN_DAYS_BEFORE = new Date(CHECK_IN_AT - 10 * DAY);

describeWithDb("booking lifecycle against Postgres", () => {
  let db: Client;
  let calls: Parameters<RefundFn>[0][];
  let refund: RefundFn;
  let bookingId: string;
  let reservationIds: string[];
  let ids: Awaited<ReturnType<typeof seedProperty>>;
  const guest = { kind: "guest" as const, userId: "test-guest" };
  const host = { kind: "host" as const, userId: "test-host" };
  /** Support, acting for the hotel: the only way to refund an upcoming stay without cancelling it. */
  const support = { ...host, via: "admin" as const };

  const lifecycleDb = (): LifecycleDb => ({
    query: (text, values) => db.query(text, values as unknown[]),
    transaction: async (fn) => {
      await db.query("SAVEPOINT lifecycle");
      try {
        const out = await fn({ query: (text, values) => db.query(text, values as unknown[]) });
        await db.query("RELEASE SAVEPOINT lifecycle");
        return out;
      } catch (error) {
        await db.query("ROLLBACK TO SAVEPOINT lifecycle");
        throw error;
      }
    },
  });
  const deps = (now = TEN_DAYS_BEFORE): LifecycleDeps => ({ refund, now: () => now, db: lifecycleDb() });
  const one = async <T,>(sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows[0] as T;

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
    calls = [];
    refund = async (i) => {
      calls.push(i);
      return { id: `re_${calls.length}`, status: "succeeded" };
    };
    // Two rooms, €100 × 3 nights each, €3 tourist tax a night: €309 a room.
    ids = await seedProperty(db, { tier: "flex" });
    await db.query(`UPDATE properties SET stripe_account_id = $2 WHERE id = $1`, [ids.propertyId, `acct_${crypto.randomUUID()}`]);
    await db.query(
      `INSERT INTO tourist_tax_rules (property_id, effective_from, charges) VALUES ($1, '2026-01-01', $2::jsonb)`,
      [ids.propertyId, JSON.stringify([{ kind: "fixed", amountCents: 300, perPerson: false, perNight: true, perRoom: true }])],
    );
    ({ bookingId, reservationIds } = await seedBooking(db, ids, { checkIn: CHECK_IN, nights: 3, rooms: 2 }));
    await confirmBookingPolicy(db, { bookingId, confirmedAt: new Date(CHECK_IN_AT - 40 * DAY) });
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  test("a guest cancelling one room refunds that room and keeps the booking", async () => {
    const result = await cancelRooms(deps(), { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
    expect(result).toEqual({
      ok: true,
      refunds: [{ reservationId: reservationIds[0], amountCents: 30_900, status: "succeeded" }],
      cancelled: { reservationIds: [reservationIds[0]], refundTotalCents: 30_900, refundFailedCents: 0, cancelsBooking: false },
    });
    expect(calls.map((c) => c.amountCents)).toEqual([30_900]);
    // Room price €300 of the €309, out of €600 on the booking: half the commission goes back.
    expect(calls.map((c) => c.roomPrice)).toEqual([{ refundCents: 30_000, totalCents: 60_000 }]);

    const res = await one<{ cancelled_at: Date | null }>(`SELECT cancelled_at FROM reservations WHERE id = $1`, [reservationIds[0]]);
    expect(res.cancelled_at).not.toBeNull();
    expect((await one<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId])).status).toBe("confirmed");
    const row = await one<{ status: string; stripe_refund_id: string }>(
      `SELECT status, stripe_refund_id FROM refunds WHERE reservation_id = $1`,
      [reservationIds[0]],
    );
    expect(row).toEqual({ status: "succeeded", stripe_refund_id: "re_1" });
  });

  test("a booking converted from an intent is refunded on the account that was charged", async () => {
    // Demo hotels have no account of their own; they charge on the platform's fallback.
    const property = await one<{ hotel_id: string }>(`SELECT hotel_id FROM bookings WHERE id = $1`, [bookingId]);
    await db.query(`UPDATE properties SET stripe_account_id = NULL WHERE id = $1`, [property.hotel_id]);
    await db.query(
      `INSERT INTO booking_intents
         (user_id, property_id, check_in_date, check_out_date, status, hold_expires_at, snapshot,
          total_cents, payment_account_id, booking_id)
       SELECT b.user_id, b.hotel_id, b.check_in_date, b.check_out_date, 'paid', NOW(), '{}'::jsonb,
              61800, 'acct_charged', b.id
         FROM bookings b WHERE b.id = $1`,
      [bookingId],
    );
    const result = await cancelRooms(deps(), { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
    expect(result.ok && result.refunds.map((r) => r.status)).toEqual(["succeeded"]);
    expect(calls.map((c) => c.stripeAccountId)).toEqual(["acct_charged"]);
  });

  test("a booking without an intent is refunded on the property's account", async () => {
    const property = await one<{ stripe_account_id: string }>(
      `SELECT p.stripe_account_id FROM bookings b JOIN properties p ON p.id = b.hotel_id WHERE b.id = $1`,
      [bookingId],
    );
    await cancelRooms(deps(), { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
    expect(calls.map((c) => c.stripeAccountId)).toEqual([property.stripe_account_id]);
  });

  test("cancelling the same room twice refunds once", async () => {
    await cancelRooms(deps(), { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
    const again = await cancelRooms(deps(), { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
    expect(again).toEqual({ ok: false, error: "already_cancelled" });
    expect(calls).toHaveLength(1);
    expect((await one<{ n: number }>(`SELECT COUNT(*)::int AS n FROM refunds WHERE booking_id = $1`, [bookingId])).n).toBe(1);
  });

  test("cancelling the last room cancels the booking", async () => {
    await cancelRooms(deps(), { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
    await cancelRooms(deps(), { bookingId, actor: guest, reservationIds: null });
    expect((await one<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId])).status).toBe("cancelled");
  });

  test("a host cancellation refunds every room in full, one Stripe refund per room", async () => {
    const late = new Date(CHECK_IN_AT - 2 * 3_600_000);
    const result = await cancelRooms(deps(late), { bookingId, actor: host, reservationIds: null });
    expect(result.ok && result.refunds.map((r) => r.amountCents)).toEqual([30_900, 30_900]);
    expect(calls.map((c) => c.amountCents)).toEqual([30_900, 30_900]);
    expect(new Set(calls.map((c) => c.idempotencyKey)).size).toBe(2);
  });

  test("a late guest cancellation refunds the tourist tax alone and names no room price, so no commission goes back", async () => {
    const late = new Date(CHECK_IN_AT - 2 * 3_600_000);
    const result = await cancelRooms(deps(late), { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
    expect(result.ok && result.refunds.map((r) => r.amountCents)).toEqual([900]);
    expect(calls.map((c) => ({ amountCents: c.amountCents, roomPrice: c.roomPrice }))).toEqual([
      { amountCents: 900, roomPrice: { refundCents: 0, totalCents: 60_000 } },
    ]);
  });

  test("a no-show can't be marked before the arrival window closes; after, only the tourist tax goes back", async () => {
    expect(await markNoShow(deps(), { bookingId, actor: host })).toEqual({ ok: false, error: "not_allowed" });

    const afterWindow = new Date(CHECK_IN_AT + 12 * 3_600_000);
    const result = await markNoShow(deps(afterWindow), { bookingId, actor: host });
    expect(result.ok && result.refunds.map((r) => [r.amountCents, r.status])).toEqual([
      [900, "succeeded"],
      [900, "succeeded"],
    ]);
    expect((await one<{ status: string }>(`SELECT status FROM bookings WHERE id = $1`, [bookingId])).status).toBe("no_show");
    // No room price refunded, so no commission goes back.
    expect(calls.map((c) => c.roomPrice)).toEqual([
      { refundCents: 0, totalCents: 60_000 },
      { refundCents: 0, totalCents: 60_000 },
    ]);
    const rows = (await db.query(`SELECT reason, tourist_tax_cents::int AS tax FROM refunds WHERE booking_id = $1`, [bookingId])).rows;
    expect(rows).toEqual([
      { reason: "no_show", tax: 900 },
      { reason: "no_show", tax: 900 },
    ]);
  });

  test("a no-show moves no money where the town taxes nights not stayed, or under rev. 3", async () => {
    const afterWindow = new Date(CHECK_IN_AT + 12 * 3_600_000);
    await db.query(
      `UPDATE reservations SET nights = (
         SELECT jsonb_agg(n || jsonb_build_object('unstayedTaxCents', n->'touristTaxCents')) FROM jsonb_array_elements(nights) n
       ) WHERE id = $1`,
      [reservationIds[0]],
    );
    await db.query(`UPDATE reservations SET policy_version = 'annex-b-2026-10-30-rev3' WHERE id = $1`, [reservationIds[1]]);
    expect(await markNoShow(deps(afterWindow), { bookingId, actor: host })).toEqual({ ok: true, refunds: [] });
    expect((await one<{ n: number }>(`SELECT COUNT(*)::int AS n FROM refunds WHERE booking_id = $1`, [bookingId])).n).toBe(0);
    expect(calls).toHaveLength(0);
  });

  test("leaving early: the hotel's chosen room price and the unused nights' tax go back", async () => {
    const during = new Date(CHECK_IN_AT + 3_600_000);
    await markCheckedIn(deps(during), { bookingId, actor: host });
    const result = await recordEarlyDeparture(deps(during), {
      bookingId,
      actor: host,
      lastNightStayed: "2031-11-10",
      roomRefundCents: 25_000,
    });
    // Two unused nights a room (€200 + €6 tax): room a fully, room b €50.
    expect(result.ok && result.refunds.map((r) => r.amountCents)).toEqual([20_600, 5_600]);
    expect(calls.map((c) => c.roomPrice?.refundCents)).toEqual([20_000, 5_000]);
  });

  test("leaving early with nothing chosen refunds only the unused nights' tax", async () => {
    const during = new Date(CHECK_IN_AT + 3_600_000);
    await markCheckedIn(deps(during), { bookingId, actor: host });
    const result = await recordEarlyDeparture(deps(during), { bookingId, actor: host, lastNightStayed: "2031-11-10" });
    expect(result.ok && result.refunds.map((r) => r.amountCents)).toEqual([600, 600]);
  });

  test("an early departure can be recorded once after check-out, and leaves a completed booking completed", async () => {
    const after = new Date(CHECK_IN_AT + 10 * 86_400_000);
    const record = () =>
      recordEarlyDeparture(deps(after), { bookingId, actor: host, lastNightStayed: "2031-11-10", roomRefundCents: 25_000 });
    await db.query(`UPDATE bookings SET status = 'completed' WHERE id = $1`, [bookingId]);
    const result = await record();
    expect(result.ok && result.refunds.map((r) => r.amountCents)).toEqual([20_600, 5_600]);
    expect(await one(`SELECT status, departed_early_on::text AS day FROM bookings WHERE id = $1`, [bookingId])).toEqual({
      status: "completed",
      day: "2031-11-10",
    });
    expect(await record()).toEqual({ ok: false, error: "not_allowed" });
  });

  test("goodwill is capped at what was paid, and a second one has nothing left", async () => {
    const first = await issueGoodwillRefund(deps(), { bookingId, actor: support, roomPriceCents: 1_000_000, touristTax: true });
    expect(first.ok && first.refunds[0].amountCents).toBe(61_800);
    expect(await issueGoodwillRefund(deps(), { bookingId, actor: support, roomPriceCents: 1_000, touristTax: false })).toEqual({
      ok: false,
      error: "nothing_to_refund",
    });
  });

  test("before check-in time a hotel can't refund a booking and keep it; support can, and so can the hotel once it's cancelled", async () => {
    const refundAs = (actor: typeof host | typeof support, now: Date) =>
      issueGoodwillRefund(deps(now), { bookingId, actor, roomPriceCents: 1_000, touristTax: false });
    const justBefore = new Date(CHECK_IN_AT - 1);
    expect(await refundAs(host, justBefore)).toEqual({ ok: false, error: "not_allowed" });
    expect(calls).toHaveLength(0);
    expect((await refundAs(support, justBefore)).ok).toBe(true);
    expect((await refundAs(host, new Date(CHECK_IN_AT))).ok).toBe(true);
    await cancelRooms(deps(justBefore), { bookingId, actor: guest, reservationIds: null });
    expect((await refundAs(host, justBefore)).ok).toBe(true);
  });

  test("a guest can't give goodwill", async () => {
    expect(await issueGoodwillRefund(deps(), { bookingId, actor: guest, roomPriceCents: 1_000, touristTax: false })).toEqual({
      ok: false,
      error: "not_allowed",
    });
  });

  test("a Stripe failure keeps the cancellation, marks the refund failed, and a retry sends the same key", async () => {
    refund = async (i) => {
      calls.push(i);
      throw new Error("card_declined");
    };
    const result = await cancelRooms(deps(), { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
    expect(result.ok && result.refunds[0].status).toBe("failed");
    // The guest's mail says this part has not gone yet.
    expect(result.ok && result.cancelled).toMatchObject({ refundTotalCents: 30_900, refundFailedCents: 30_900 });
    expect((await one<{ status: string }>(`SELECT status FROM refunds WHERE reservation_id = $1`, [reservationIds[0]])).status).toBe(
      "failed",
    );

    refund = async (i) => {
      calls.push(i);
      return { id: "re_retry", status: "succeeded" };
    };
    const retried = await retryRefunds(deps(), { bookingId });
    expect(retried.ok && retried.refunds[0].status).toBe("succeeded");
    expect(calls[1].idempotencyKey).toBe(calls[0].idempotencyKey);
  });

  test("a retry while the original send is in flight reuses the original key", async () => {
    refund = async (i) => {
      calls.push(i);
      throw new Error("socket hang up");
    };
    await cancelRooms({ ...deps(), isDefiniteFailure: () => false }, { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
    // Last tried ten minutes ago on the test's clock, so the retry is allowed.
    // created_at moves with it, so the row is still inside Stripe's key retention.
    await db.query(
      `UPDATE refunds
          SET last_attempt_at = $2::timestamptz - interval '10 minutes',
              created_at = $2::timestamptz - interval '10 minutes'
        WHERE reservation_id = $1`,
      [reservationIds[0], TEN_DAYS_BEFORE],
    );

    refund = async (i) => {
      calls.push(i);
      return { id: "re_retry", status: "succeeded" };
    };
    const retried = await retryRefunds({ ...deps(), findRefund: async () => null }, { bookingId });
    expect(retried.ok && retried.refunds[0].status).toBe("succeeded");
    expect(calls).toHaveLength(2);
    expect(calls[1].idempotencyKey).toBe(calls[0].idempotencyKey);
  });

  test("a pending refund attempted moments ago is not re-sent", async () => {
    refund = async (i) => {
      calls.push(i);
      throw new Error("socket hang up");
    };
    await cancelRooms({ ...deps(), isDefiniteFailure: () => false }, { bookingId, actor: guest, reservationIds: [reservationIds[0]] });

    const retried = await retryRefunds({ ...deps(), findRefund: async () => null }, { bookingId });
    expect(retried).toEqual({ ok: false, error: "refund_in_progress" });
    expect(calls).toHaveLength(1);
  });

  test("a concurrent send on the same key leaves the refund pending, not failed", async () => {
    // Stripe's 409 when another request with the same key is still being processed.
    refund = async (i) => {
      calls.push(i);
      throw Object.assign(new Error("idempotency_key_in_use"), {
        type: "StripeIdempotencyError",
        code: "idempotency_key_in_use",
        statusCode: 409,
      });
    };
    // The classification @openbookings/stripe's isDefiniteRefundFailure makes
    // (packages/stripe/src/payments/refund.ts); this package does not depend on it.
    const isDefiniteFailure = (error: unknown) => {
      const e = error as { type?: string; code?: string };
      if (e.type === "StripeIdempotencyError" || e.code === "idempotency_key_in_use") return false;
      return ["StripeInvalidRequestError", "StripeCardError", "StripePermissionError", "StripeAuthenticationError"].includes(
        e.type ?? "",
      );
    };
    const result = await cancelRooms({ ...deps(), isDefiniteFailure }, { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
    expect(result.ok && result.refunds[0].status).toBe("pending");
    expect((await one<{ status: string }>(`SELECT status FROM refunds WHERE reservation_id = $1`, [reservationIds[0]])).status).toBe(
      "pending",
    );
  });

  test("each refund row is stamped when its own Stripe call starts", async () => {
    // A clock that moves a minute every time it is read.
    let ticks = 0;
    const clock = () => new Date(TEN_DAYS_BEFORE.getTime() + ticks++ * 60_000);
    await cancelRooms({ ...deps(), now: clock }, { bookingId, actor: host, reservationIds: null });
    const stamps = (
      await db.query(`SELECT last_attempt_at FROM refunds WHERE booking_id = $1 ORDER BY last_attempt_at`, [bookingId])
    ).rows as { last_attempt_at: Date }[];
    expect(stamps).toHaveLength(2);
    expect(stamps[1].last_attempt_at.getTime()).toBeGreaterThan(stamps[0].last_attempt_at.getTime());
  });

  test("a definitively failed refund is re-sent under a fresh key after a lookup miss", async () => {
    refund = async (i) => {
      calls.push(i);
      throw new Error("card_declined");
    };
    await cancelRooms(deps(), { bookingId, actor: guest, reservationIds: [reservationIds[0]] });

    refund = async (i) => {
      calls.push(i);
      return { id: "re_retry", status: "succeeded" };
    };
    const retried = await retryRefunds({ ...deps(), findRefund: async () => null }, { bookingId });
    expect(retried.ok && retried.refunds[0].status).toBe("succeeded");
    expect(calls).toHaveLength(2);
    expect(calls[1].idempotencyKey).toMatch(/:r\d+$/);
  });

  test("goodwill first, then a host cancellation: never more than was paid in total", async () => {
    await issueGoodwillRefund(deps(), { bookingId, actor: support, roomPriceCents: 50_000, touristTax: false });
    await cancelRooms(deps(), { bookingId, actor: host, reservationIds: null });
    const total = await one<{ total: number }>(
      `SELECT SUM(amount_cents)::int AS total FROM refunds WHERE booking_id = $1`,
      [bookingId],
    );
    expect(total.total).toBe(61_800);
  });

  test("a timeout leaves the refund pending and audited; a retry finds it on Stripe instead of paying again", async () => {
    refund = async (i) => {
      calls.push(i);
      throw new Error("socket hang up");
    };
    const problems: unknown[] = [];
    const uncertain = { ...deps(), isDefiniteFailure: () => false, onRefundProblem: (p: unknown) => problems.push(p) };
    const result = await cancelRooms(uncertain, { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
    expect(result.ok && result.refunds[0].status).toBe("pending");
    expect(problems).toHaveLength(1);
    const audit = await one<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM audit_log WHERE action = 'refund.uncertain' AND detail->>'bookingId' = $1`,
      [bookingId],
    );
    expect(audit.n).toBe(1);

    // Ten minutes later: a pending row tried moments ago is left to its original send.
    const retried = await retryRefunds(
      { ...deps(new Date(TEN_DAYS_BEFORE.getTime() + 10 * 60_000)), findRefund: async () => ({ id: "re_already" }) },
      { bookingId },
    );
    expect(retried.ok && retried.refunds[0].status).toBe("succeeded");
    expect(calls).toHaveLength(1);
    expect(
      (await one<{ stripe_refund_id: string }>(`SELECT stripe_refund_id FROM refunds WHERE reservation_id = $1`, [reservationIds[0]]))
        .stripe_refund_id,
    ).toBe("re_already");
  });

  test("a guest can't cancel once check-in time has passed", async () => {
    const afterCheckIn = new Date(CHECK_IN_AT + 3_600_000);
    expect(await cancelRooms(deps(afterCheckIn), { bookingId, actor: guest, reservationIds: null })).toEqual({
      ok: false,
      error: "not_allowed",
    });
  });
  test("cancel writes rooms_cancelled and refund_succeeded", async () => {
    await cancelRooms(deps(), { bookingId, actor: guest, reservationIds: null });
    const events = (await loadBookingEvents(db, bookingId)).filter((e) => e.kind !== "confirmed");
    expect(events.map((e) => e.kind)).toEqual(["rooms_cancelled", ...reservationIds.map(() => "refund_succeeded")] as BookingEventKind[]);
    expect(events[0].actorKind).toBe("guest");
    expect(events[0].actorId).toBe("test-guest");
    expect(events[0].data.cancelsBooking).toBe(true);
    expect(events[1].actorKind).toBe("system");
    expect(events.slice(1).map((e) => e.reservationId).sort()).toEqual([...reservationIds].sort());
  });

  test("no-show writes no_show with via admin", async () => {
    const afterWindow = new Date(CHECK_IN_AT + 12 * 3_600_000);
    await markNoShow(deps(afterWindow), { bookingId, actor: { ...host, via: "admin" } });
    const events = (await loadBookingEvents(db, bookingId)).filter((e) => e.kind === "no_show");
    expect(events).toHaveLength(1);
    expect(events[0].actorKind).toBe("host");
    expect(events[0].data.via).toBe("admin");
  });

  test("check-in writes checked_in", async () => {
    const during = new Date(CHECK_IN_AT + 3_600_000);
    expect(await markCheckedIn(deps(during), { bookingId, actor: host })).toEqual({ ok: true, refunds: [] });
    const events = (await loadBookingEvents(db, bookingId)).filter((e) => e.kind === "checked_in");
    expect(events).toHaveLength(1);
    expect(events[0].actorKind).toBe("host");
  });

  test("early departure writes early_departure with the last night stayed", async () => {
    const during = new Date(CHECK_IN_AT + 3_600_000);
    await markCheckedIn(deps(during), { bookingId, actor: host });
    const result = await recordEarlyDeparture(deps(during), { bookingId, actor: host, lastNightStayed: "2031-11-10" });
    expect(result.ok).toBe(true);
    const events = (await loadBookingEvents(db, bookingId)).filter((e) => e.kind === "early_departure");
    expect(events).toHaveLength(1);
    expect(events[0].data.lastNightStayed).toBe("2031-11-10");
  });

  test("goodwill writes goodwill_refund with the requested and capped amount", async () => {
    await issueGoodwillRefund(deps(), { bookingId, actor: support, roomPriceCents: 1_000_000, touristTax: true });
    const events = (await loadBookingEvents(db, bookingId)).filter((e) => e.kind === "goodwill_refund");
    expect(events).toHaveLength(1);
    expect(events[0].data).toEqual({ requestedCents: 1_001_800, amountCents: 61_800, touristTaxCents: 1_800, via: "admin" });
  });

  test("a refund Stripe refuses writes refund_failed as the system", async () => {
    refund = async () => {
      throw new Error("card_declined");
    };
    await cancelRooms(deps(), { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
    const events = (await loadBookingEvents(db, bookingId)).filter((e) => e.kind === "refund_failed");
    expect(events).toHaveLength(1);
    expect(events[0].actorKind).toBe("system");
    expect(events[0].reservationId).toBe(reservationIds[0]);
    expect(String(events[0].data.error)).toContain("card_declined");
    expect(events[0].data.amountCents).toBe(30_900);
    const audit = await one<{ detail: Record<string, unknown> }>(
      `SELECT detail FROM audit_log WHERE action = 'refund.failed' AND detail->>'bookingId' = $1`,
      [bookingId],
    );
    expect(audit.detail.amountCents).toBe(30_900);
    expect(audit.detail).not.toHaveProperty("amount");
  });

  test("an admin retry stamps via admin on the refund outcome event", async () => {
    refund = async () => {
      throw new Error("card_declined");
    };
    await cancelRooms(deps(), { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
    refund = async () => ({ id: "re_retry", status: "succeeded" });
    await retryRefunds(deps(), { bookingId, via: "admin" });
    const events = (await loadBookingEvents(db, bookingId)).filter((e) => e.kind === "refund_succeeded");
    expect(events).toHaveLength(1);
    expect(events[0].data.via).toBe("admin");
  });

  test("a refused action writes nothing", async () => {
    const afterWindow = new Date(CHECK_IN_AT + 12 * 3_600_000);
    expect(await markNoShow(deps(afterWindow), { bookingId, actor: guest })).toEqual({ ok: false, error: "not_allowed" });
    expect((await loadBookingEvents(db, bookingId)).filter((e) => e.kind !== "confirmed")).toEqual([]);
  });

  test("confirming writes confirmed once", async () => {
    await confirmBookingPolicy(db, { bookingId, confirmedAt: new Date(CHECK_IN_AT - 40 * DAY) });
    await confirmBookingPolicy(db, { bookingId, confirmedAt: new Date(CHECK_IN_AT - 40 * DAY) });
    expect((await loadBookingEvents(db, bookingId)).filter((e) => e.kind === "confirmed")).toHaveLength(1);
  });

  test("a failing event insert after the refund never changes the refund outcome", async () => {
    const base = lifecycleDb();
    const failing: LifecycleDb = {
      ...base,
      query: (text, values) =>
        text.includes("INSERT INTO booking_events") ? Promise.reject(new Error("events down")) : base.query(text, values),
    };
    const errors = console.error;
    console.error = () => {};
    try {
      const result = await cancelRooms({ ...deps(), db: failing }, { bookingId, actor: guest, reservationIds: null });
      expect(result.ok && result.refunds.map((r) => r.status)).toEqual(reservationIds.map(() => "succeeded"));
    } finally {
      console.error = errors;
    }
    expect(calls).toHaveLength(reservationIds.length);
    const statuses = (await db.query(`SELECT status FROM refunds WHERE booking_id = $1`, [bookingId])).rows as { status: string }[];
    expect(statuses.map((r) => r.status)).toEqual(reservationIds.map(() => "succeeded"));
    const audit = await one<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM audit_log WHERE action IN ('refund.failed', 'refund.uncertain') AND detail->>'bookingId' = $1`,
      [bookingId],
    );
    expect(audit.n).toBe(0);
  });
  test("cancel writes amounts in cents on rooms_cancelled and refund_succeeded, and the refund row", async () => {
    await cancelRooms(deps(), { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
    const events = await loadBookingEvents(db, bookingId);
    expect(events.find((e) => e.kind === "rooms_cancelled")?.data.refundTotalCents).toBe(30_900);
    expect(events.find((e) => e.kind === "refund_succeeded")?.data.amountCents).toBe(30_900);
    const row = await one<{ accommodation_cents: string; tourist_tax_cents: string; amount_cents: string; breakdown: { refund: unknown } }>(
      `SELECT accommodation_cents, tourist_tax_cents, amount_cents, breakdown FROM refunds WHERE reservation_id = $1`,
      [reservationIds[0]],
    );
    expect([row.accommodation_cents, row.tourist_tax_cents, row.amount_cents].map(Number)).toEqual([30_000, 900, 30_900]);
    expect(row.breakdown.refund).toEqual({ accommodationCents: 30_000, touristTaxCents: 900, totalCents: 30_900 });
  });

  test("a 2-night €186.50 room, one of two, refunds exactly 18650 and exactly half the commission base (Review Focus 4)", async () => {
    // A second booking: two rooms, two nights of €93.25 each, no tourist tax.
    const priced = await seedBooking(db, ids, { checkIn: CHECK_IN, nights: 2, rooms: 2 });
    const nights = [
      { date: "2031-11-10", priceCents: 9_325 },
      { date: "2031-11-11", priceCents: 9_325 },
    ];
    await confirmBookingPolicy(db, {
      bookingId: priced.bookingId,
      confirmedAt: new Date(CHECK_IN_AT - 40 * DAY),
      nightPrices: Object.fromEntries(priced.reservationIds.map((id) => [id, nights])),
      touristTaxCents: Object.fromEntries(priced.reservationIds.map((id) => [id, 0])),
    });

    const result = await cancelRooms(deps(), { bookingId: priced.bookingId, actor: guest, reservationIds: [priced.reservationIds[0]] });
    expect(result.ok && result.cancelled?.refundTotalCents).toBe(18_650);
    // Stripe gets the stored cents as they are, and the room-price part of
    // €373.00: half of it, so exactly half the commission goes back.
    expect(calls.map((c) => ({ amountCents: c.amountCents, roomPrice: c.roomPrice }))).toEqual([
      { amountCents: 18_650, roomPrice: { refundCents: 18_650, totalCents: 37_300 } },
    ]);
    const row = await one<{ amount_cents: string; accommodation_cents: string }>(
      `SELECT amount_cents, accommodation_cents FROM refunds WHERE reservation_id = $1`,
      [priced.reservationIds[0]],
    );
    expect([row.amount_cents, row.accommodation_cents].map(Number)).toEqual([18_650, 18_650]);
  });

  test('a host goodwill of "12,50" refunds 1250', async () => {
    const typed = parseEuroInput("12,50");
    if (!typed.ok) throw new Error(typed.error);
    const result = await issueGoodwillRefund(deps(), { bookingId, actor: support, roomPriceCents: typed.cents, touristTax: false });
    expect(result).toEqual({ ok: true, refunds: [{ reservationId: null, amountCents: 1_250, status: "succeeded" }] });
    expect(calls.map((c) => c.amountCents)).toEqual([1_250]);
    const row = await one<{ amount_cents: string; accommodation_cents: string; breakdown: unknown }>(
      `SELECT amount_cents, accommodation_cents, breakdown FROM refunds WHERE booking_id = $1 AND reason = 'goodwill'`,
      [bookingId],
    );
    expect([row.amount_cents, row.accommodation_cents].map(Number)).toEqual([1_250, 1_250]);
    expect(row.breakdown).toEqual({ requestedCents: 1_250, cappedCents: 1_250 });
  });

  const goodwill = (roomPriceCents: number, touristTax: boolean) =>
    issueGoodwillRefund(deps(), { bookingId, actor: support, roomPriceCents, touristTax });
  const refundedParts = () =>
    one<{ room: number; tax: number }>(
      `SELECT SUM(accommodation_cents)::int AS room, SUM(tourist_tax_cents)::int AS tax FROM refunds WHERE booking_id = $1`,
      [bookingId],
    );

  test("refunding only tourist tax tells Stripe no room price went back", async () => {
    await goodwill(0, true);
    expect(calls.map((c) => [c.amountCents, c.roomPrice])).toEqual([[1_800, { refundCents: 0, totalCents: 60_000 }]]);
    expect(await refundedParts()).toEqual({ room: 0, tax: 1_800 });
  });

  test("refunding both keeps the split", async () => {
    await goodwill(1_000, true);
    expect(calls.map((c) => [c.amountCents, c.roomPrice?.refundCents])).toEqual([[2_800, 1_000]]);
  });

  test("tax first, then the hotel cancels: all room price goes back, so all commission does", async () => {
    await goodwill(0, true);
    await cancelRooms(deps(), { bookingId, actor: host, reservationIds: null });
    expect(await refundedParts()).toEqual({ room: 60_000, tax: 1_800 });
    expect(calls.reduce((sum, c) => sum + (c.roomPrice?.refundCents ?? 0), 0)).toBe(60_000);
  });

  test("tax first, then an early departure: the tax isn't refunded again, and the preview says so", async () => {
    const during = new Date(CHECK_IN_AT + 3_600_000);
    await goodwill(0, true);
    await markCheckedIn(deps(during), { bookingId, actor: host });
    const event = { kind: "early_departure" as const, lastNightStayed: CHECK_IN };
    expect((await previewRefund({ bookingId, reservationIds: null, event }, deps(during)))?.totalCents).toBe(0);
    expect(await recordEarlyDeparture(deps(during), { bookingId, actor: host, lastNightStayed: CHECK_IN })).toEqual({ ok: true, refunds: [] });
  });

  test("an early departure, then the tax: only what is left of it goes back", async () => {
    const during = new Date(CHECK_IN_AT + 3_600_000);
    await recordEarlyDeparture(deps(during), { bookingId, actor: host, lastNightStayed: CHECK_IN });
    const result = await goodwill(0, true);
    expect(result.ok && result.refunds.map((r) => r.amountCents)).toEqual([600]);
    expect(await refundedParts()).toEqual({ room: 0, tax: 1_800 });
  });

  test("tax first, then a no-show: nothing is left to go back, and the preview says so", async () => {
    const afterWindow = new Date(CHECK_IN_AT + 12 * 3_600_000);
    await goodwill(0, true);
    expect((await previewRefund({ bookingId, reservationIds: null, event: { kind: "no_show" } }, deps(afterWindow)))?.totalCents).toBe(0);
    expect(await markNoShow(deps(afterWindow), { bookingId, actor: host })).toEqual({ ok: true, refunds: [] });
  });

  test("a refused tax refund keeps its split when it is retried", async () => {
    const works = refund;
    refund = async () => {
      throw new Error("card_declined");
    };
    await goodwill(0, true);
    refund = works;
    await retryRefunds({ ...deps(), findRefund: async () => null }, { bookingId });
    expect(calls.map((c) => c.roomPrice?.refundCents)).toEqual([0]);
  });

  describe("a booking with rules this release doesn't know", () => {
    const unknownRules = () => db.query(`UPDATE reservations SET policy_version = 'annex-b-2099-rev9' WHERE booking_id = $1`, [bookingId]);
    const quietly = async <T,>(fn: () => Promise<T>): Promise<T> => {
      const spy = spyOn(console, "error").mockImplementation(() => {});
      try {
        return await fn();
      } finally {
        spy.mockRestore();
      }
    };

    test("nothing can be done with it, and its rooms keep their nights", async () => {
      expect((await loadBookingState(lifecycleDb(), bookingId, TEN_DAYS_BEFORE))!.rulesKnown).toBe(true);
      await unknownRules();
      const spy = spyOn(console, "error").mockImplementation(() => {});
      const state = (await loadBookingState(lifecycleDb(), bookingId, TEN_DAYS_BEFORE))!;
      const logged = spy.mock.calls.map((c) => c.join(" "));
      spy.mockRestore();
      expect(state.rulesKnown).toBe(false);
      expect(state.actions).toEqual([]);
      expect(state.rooms.map((r) => r.nights.length)).toEqual([3, 3]);
      expect(logged).toEqual([`unknown policy version annex-b-2099-rev9 ${bookingId}`]);
    });

    test("no refund is worked out, and cancelling is refused", async () => {
      await unknownRules();
      const now = new Date(CHECK_IN_AT + 12 * 3_600_000);
      await quietly(async () => {
        expect(await previewRefund({ bookingId, reservationIds: null }, deps())).toBeNull();
        expect(await previewRefund({ bookingId, reservationIds: null, event: { kind: "no_show" } }, deps(now))).toBeNull();
        const event = { kind: "early_departure" as const, lastNightStayed: CHECK_IN };
        expect(await previewRefund({ bookingId, reservationIds: null, event }, deps(now))).toBeNull();
        for (const actor of [guest, host]) {
          expect(await cancelRooms(deps(), { bookingId, actor, reservationIds: null })).toEqual({ ok: false, error: "not_allowed" });
        }
      });
      expect((await one<{ n: number }>(`SELECT COUNT(*)::int AS n FROM refunds WHERE booking_id = $1`, [bookingId])).n).toBe(0);
    });

    test("a refused tax refund is still retried with its split, so no commission comes back on tax", async () => {
      const works = refund;
      refund = async () => {
        throw new Error("card_declined");
      };
      await goodwill(0, true);
      refund = works;
      await unknownRules();
      await quietly(() => retryRefunds({ ...deps(), findRefund: async () => null }, { bookingId }));
      expect(calls.map((c) => [c.amountCents, c.roomPrice])).toEqual([[1_800, { refundCents: 0, totalCents: 60_000 }]]);
    });
  });

  // What Roy tells hosts (`settle`) against what the actions really refund.
  const AFTER_ARRIVAL = new Date(CHECK_IN_AT + 12 * 3_600_000);
  const LATE = new Date(CHECK_IN_AT - 2 * 3_600_000);
  const NIGHT_1 = CHECK_IN;
  const cases: { name: string; now: Date; situation: Situation; end: "least" | "most"; act: (d: LifecycleDeps) => Promise<LifecycleResult> }[] = [
    { name: "left early, no more than it must", now: AFTER_ARRIVAL, situation: { kind: "early_departure", lastNightStayed: NIGHT_1 }, end: "least", act: (d) => recordEarlyDeparture(d, { bookingId, actor: host, lastNightStayed: NIGHT_1 }) },
    { name: "left early, every night", now: AFTER_ARRIVAL, situation: { kind: "early_departure", lastNightStayed: NIGHT_1 }, end: "most", act: (d) => recordEarlyDeparture(d, { bookingId, actor: host, lastNightStayed: NIGHT_1, roomRefundCents: 40_000 }) },
    { name: "no-show", now: AFTER_ARRIVAL, situation: { kind: "no_show" }, end: "least", act: (d) => markNoShow(d, { bookingId, actor: host }) },
    { name: "guest cancels in time", now: TEN_DAYS_BEFORE, situation: { kind: "guest_cancellation", at: TEN_DAYS_BEFORE }, end: "least", act: (d) => cancelRooms(d, { bookingId, actor: guest, reservationIds: null }) },
    { name: "guest cancels late", now: LATE, situation: { kind: "guest_cancellation", at: LATE }, end: "least", act: (d) => cancelRooms(d, { bookingId, actor: guest, reservationIds: null }) },
    { name: "hotel cancels", now: LATE, situation: { kind: "host_cancellation" }, end: "least", act: (d) => cancelRooms(d, { bookingId, actor: host, reservationIds: null }) },
    { name: "a refund the hotel chooses", now: AFTER_ARRIVAL, situation: { kind: "goodwill", roomPriceCents: 5_000, touristTax: false }, end: "least", act: (d) => issueGoodwillRefund(d, { bookingId, actor: host, roomPriceCents: 5_000, touristTax: false }) },
  ];
  const refundRows = () =>
    one<{ roomPriceCents: number; touristTaxCents: number }>(
      `SELECT COALESCE(SUM(accommodation_cents), 0)::int AS "roomPriceCents", COALESCE(SUM(tourist_tax_cents), 0)::int AS "touristTaxCents"
         FROM refunds WHERE booking_id = $1`,
      [bookingId],
    );
  const before = {
    nothing: async () => {},
    "tax back": async (now: Date) => void (await issueGoodwillRefund(deps(now), { bookingId, actor: support, roomPriceCents: 0, touristTax: true })),
    "room price back": async (now: Date) => void (await issueGoodwillRefund(deps(now), { bookingId, actor: support, roomPriceCents: 5_000, touristTax: false })),
    "one room cancelled and room price back": async (now: Date) => {
      await cancelRooms(deps(LATE), { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
      await issueGoodwillRefund(deps(now), { bookingId, actor: support, roomPriceCents: 5_000, touristTax: false });
    },
  };
  for (const [first, prepare] of Object.entries(before)) {
    for (const oldTerms of [false, true]) {
      test.each(cases)(`settle says what the action refunds (first: ${first}, old terms: ${oldTerms}): $name`, async (c) => {
        if (oldTerms) await db.query(`UPDATE reservations SET policy_version = 'annex-b-2026-10-30-rev3' WHERE booking_id = $1`, [bookingId]);
        await prepare(c.now);
        const said = settle((await loadBookingState(lifecycleDb(), bookingId, c.now))!, c.situation);
        const rowsBefore = await refundRows();
        expect((await c.act(deps(c.now))).ok).toBe(true);
        const rowsAfter = await refundRows();
        expect(said.ok && said[c.end].toDo).toEqual({
          roomPriceCents: rowsAfter.roomPriceCents - rowsBefore.roomPriceCents,
          touristTaxCents: rowsAfter.touristTaxCents - rowsBefore.touristTaxCents,
        });
        if (c.situation.kind === "goodwill") return;
        const after = settle((await loadBookingState(lifecycleDb(), bookingId, c.now))!, c.situation);
        expect(after.ok && after[c.end].toDo).toEqual({ roomPriceCents: 0, touristTaxCents: 0 });
      });
    }
  }

  test("a recorded departure keeps its tax when an earlier refund capped the room price", async () => {
    // The town taxes nights not stayed, so the tax follows the room price the hotel chooses.
    await db.query(
      `UPDATE reservations SET nights = (
         SELECT jsonb_agg(n || jsonb_build_object('unstayedTaxCents', n->'touristTaxCents')) FROM jsonb_array_elements(nights) n
       ) WHERE booking_id = $1`,
      [bookingId],
    );
    await issueGoodwillRefund(deps(AFTER_ARRIVAL), { bookingId, actor: host, roomPriceCents: 50_000, touristTax: false });
    await recordEarlyDeparture(deps(AFTER_ARRIVAL), { bookingId, actor: host, lastNightStayed: NIGHT_1, roomRefundCents: 40_000 });
    expect(await refundRows()).toEqual({ roomPriceCents: 60_000, touristTaxCents: 1_200 });
    const s = settle((await loadBookingState(lifecycleDb(), bookingId, AFTER_ARRIVAL))!, { kind: "early_departure", lastNightStayed: NIGHT_1 });
    if (!s.ok) throw new Error(s.error);
    expect([s.most.owed, s.most.already, s.most.toDo].map((p) => p.touristTaxCents)).toEqual([1_200, 1_200, 0]);
  });

  test("the state names who cancelled a room, what returns commission and what didn't go through", async () => {
    await cancelRooms(deps(), { bookingId, actor: guest, reservationIds: [reservationIds[0]] });
    await db.query(
      `INSERT INTO refunds (booking_id, accommodation_cents, tourist_tax_cents, amount_cents, breakdown, status, idempotency_key, source)
       VALUES ($1, 1000, 0, 1000, '{}', 'succeeded', $2, 'stripe_dashboard')`,
      [bookingId, crypto.randomUUID()],
    );
    refund = async () => {
      throw new Error("refused");
    };
    await issueGoodwillRefund(deps(), { bookingId, actor: support, roomPriceCents: 2_000, touristTax: false });
    const state = (await loadBookingState(lifecycleDb(), bookingId, TEN_DAYS_BEFORE))!;
    expect(state.rooms.find((r) => r.reservationId === reservationIds[0])!.cancelledBy).toBe("guest");
    expect(state.rooms.find((r) => r.reservationId === reservationIds[1])!.cancelledBy).toBeUndefined();
    expect(state.refunded).toEqual({ roomPriceCents: 33_000, touristTaxCents: 900 });
    expect(state.returnsCommission).toEqual({ roomPriceCents: 30_000, amountCents: 30_900 });
    expect(state.notThroughCents).toBe(2_000);
    expect(state.refundedInStripeCents).toBe(1_000);
    expect(state.disputeLost).toBe(false);
  });
});
