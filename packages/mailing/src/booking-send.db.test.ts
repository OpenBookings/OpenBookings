import { EARLY_DEPARTURE_LINE, NO_SHOW_LINE, POLICY_VERSION, policyRuleLines, UNKNOWN_RULES_LINE } from "@openbookings/pricing";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { Client } from "pg";
import { bookingReference } from "@openbookings/db/booking-reference";
import { applyPendingMigrations, connectionString, describeWithDb, seedBooking, seedProperty } from "@openbookings/db/testing";
import type { trackMail } from "./tracking";
import { readable } from "./test-html";
import { sendBookingCancelled, sendBookingConfirmed, sendChannelDeliveryFailed, sendOversoldRefunded, sendRefundIssued, type SendDeps } from "./booking-send";

let db: Client;
let sent: { to: string; subject: string; html: string }[];

const urls = { webUrl: "https://web.test", businessUrl: "https://biz.test" };
const transport: NonNullable<SendDeps["transport"]> = async (m) => {
  sent.push({ ...m, html: readable(m.html) });
};
const deps = (extra: SendDeps = {}): SendDeps => ({ db, transport, urls, testing: false, ...extra });
const one = async <T,>(sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows[0] as T;

describeWithDb("booking emails against Postgres", () => {
  let bookingId: string;
  let reservationIds: string[];
  let propertyId: string;
  let guestEmail: string;
  const ownerEmails: string[] = [];

  beforeAll(async () => {
    db = new Client({ connectionString });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
  });
  beforeEach(async () => {
    sent = [];
    ownerEmails.length = 0;
    await db.query("BEGIN");
    await applyPendingMigrations(db);
    const ids = await seedProperty(db, { tier: "flex" });
    propertyId = ids.propertyId;
    await db.query(`UPDATE properties SET name = 'Hotel <Test>' WHERE id = $1`, [propertyId]);
    const org = crypto.randomUUID();
    await db.query(`INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, 'Org', $1, NOW())`, [org]);
    await db.query(`UPDATE properties SET organization_id = $2 WHERE id = $1`, [propertyId, org]);
    for (const role of ["owner", "owner", "member"]) {
      const id = crypto.randomUUID();
      const email = `${role}-${id}@example.test`;
      await db.query(`INSERT INTO "user" (id, name, email, "emailVerified", account_type) VALUES ($1, 'Host', $2, true, 'business'::account_type)`, [id, email]);
      await db.query(`INSERT INTO "member" (id, "organizationId", "userId", role, "createdAt") VALUES (gen_random_uuid()::text, $1, $2, $3, NOW())`, [org, id, role]);
      if (role === "owner") ownerEmails.push(email);
    }
    ({ bookingId, reservationIds } = await seedBooking(db, ids, { checkIn: "2027-03-12", nights: 2, rooms: 2 }));
    // The second room is a different room, so a partial cancel can be told apart.
    const suite = await one<{ id: string }>(`INSERT INTO rooms (property_id, name, base_occupancy, max_adults, total_units, is_active) VALUES ($1, 'Garden Suite', 2, 2, 2, true) RETURNING id`, [propertyId]);
    await db.query(`UPDATE reservations SET room_id = $2 WHERE id = $1`, [reservationIds[1], suite.id]);
    await db.query(`UPDATE rooms SET name = 'Deluxe Double' WHERE id = $1`, [ids.roomId]);
    // €100 a night + €3 tax, two nights, two rooms = €412.
    await db.query(`UPDATE reservations SET nights = $1::jsonb`, [JSON.stringify([{ date: "2027-03-12", priceCents: 10_000, touristTaxCents: 300 }, { date: "2027-03-13", priceCents: 10_000, touristTaxCents: 300 }])]);
    await db.query(`UPDATE reservations SET tourist_tax_cents = 600, tourist_tax_lines = $2::jsonb WHERE booking_id = $1`, [
      bookingId,
      JSON.stringify([{ label: "€1.50 per person per night", amountCents: 600, effectiveFrom: "2026-01-01" }]),
    ]);
    // As convertIntentToBooking stores it, in the transaction that makes the booking.
    await db.query(`UPDATE reservations SET policy_version = $2 WHERE booking_id = $1`, [bookingId, POLICY_VERSION]);
    await db.query(
      `UPDATE bookings SET rooms_total_cents = 40000, tourist_tax_cents = 1200, total_cents = 41200, commission_cents = 1800 WHERE id = $1`,
      [bookingId],
    );
    guestEmail = (await one<{ email: string }>(`SELECT u.email FROM bookings b JOIN "user" u ON u.id = b.user_id WHERE b.id = $1`, [bookingId])).email;
  });
  afterEach(async () => {
    await db.query("ROLLBACK");
  });

  const to = () => sent.map((m) => m.to).sort();

  test("a confirmation goes to the guest and to every owner, with rooms and total", async () => {
    await sendBookingConfirmed(bookingId, deps());
    expect(to()).toEqual([guestEmail, ...ownerEmails].sort());
    const guestMail = sent.find((m) => m.to === guestEmail)!;
    expect(guestMail.subject).toBe("Booking confirmed: Hotel <Test>");
    expect(guestMail.html).toContain("Hotel &lt;Test&gt;");
    expect(guestMail.html).toContain("Deluxe Double");
    expect(guestMail.html).toContain("Garden Suite");
    expect(guestMail.html).toContain("€412.00");
    expect(guestMail.html).toContain("Fri 12 Mar 2027");
    expect(guestMail.html).toContain(`https://web.test/bookings/${bookingId}`);
    expect(sent.find((m) => m.to !== guestEmail)!.html).toContain("https://biz.test/dashboard/bookings/reservations");
    // What leaving early and a no-show cost, kept with the confirmation (CRD art. 8(7)).
    expect(guestMail.html).toContain(EARLY_DEPARTURE_LINE);
    expect(guestMail.html).toContain(NO_SHOW_LINE);
  });

  test("the confirmation states the rules the booking was made under; without a version, rev. 2", async () => {
    await db.query(`UPDATE reservations SET policy_version = NULL WHERE booking_id = $1`, [bookingId]);
    await sendBookingConfirmed(bookingId, deps());
    const guestMail = sent.find((m) => m.to === guestEmail)!.html;
    expect(guestMail).toContain(policyRuleLines(null).noShow);
    expect(guestMail).not.toContain(NO_SHOW_LINE);
  });

  test("a confirmation under rules this release doesn't know says that once", async () => {
    await db.query(`UPDATE reservations SET policy_version = 'annex-b-2099-rev9' WHERE booking_id = $1`, [bookingId]);
    await sendBookingConfirmed(bookingId, deps());
    const guestMail = sent.find((m) => m.to === guestEmail)!.html;
    expect(guestMail.split(UNKNOWN_RULES_LINE)).toHaveLength(2);
  });

  test("the confirmation itemises the stay from what the booking stored", async () => {
    await db.query(
      `INSERT INTO property_content (property_id, legal_company_name, vat_number) VALUES ($1, 'Test <Hotels> BV', 'NL001')
       ON CONFLICT (property_id) DO UPDATE SET legal_company_name = EXCLUDED.legal_company_name, vat_number = EXCLUDED.vat_number`,
      [propertyId],
    );
    await sendBookingConfirmed(bookingId, deps());
    const guestMail = sent.find((m) => m.to === guestEmail)!.html;
    expect(guestMail).toContain("Fri 12 Mar 2027 · 2 nights × €100.00");
    expect(guestMail).toContain("Tourist tax (€1.50 per person per night)");
    expect(guestMail).toContain("€400.00");
    expect(guestMail).toContain("€12.00");
    expect(guestMail).toContain("€412.00");
    expect(guestMail).toContain(bookingReference(bookingId));
    expect(guestMail).toContain("Test &lt;Hotels&gt; BV");
    expect(guestMail).toContain("NL001");
    expect(guestMail.toLowerCase()).not.toContain("commission");

    const hostMail = sent.find((m) => m.to !== guestEmail)!.html;
    expect(hostMail).toContain("−€18.00");
    expect(hostMail).toContain("€394.00");
  });

  test("the seller is the operator from Billing, over the hotel's old copy", async () => {
    await db.query(
      `INSERT INTO property_content (property_id, legal_company_name, vat_number) VALUES ($1, 'Old Copy BV', 'NL002')
       ON CONFLICT (property_id) DO UPDATE SET legal_company_name = EXCLUDED.legal_company_name, vat_number = EXCLUDED.vat_number`,
      [propertyId],
    );
    await db.query(
      `INSERT INTO billing_profiles (organization_id, legal_name, vat_id)
       SELECT organization_id, 'Billing Hotels BV', 'NL859371246B01' FROM properties WHERE id = $1`,
      [propertyId],
    );
    await sendBookingConfirmed(bookingId, deps());
    const guestMail = sent.find((m) => m.to === guestEmail)!.html;
    expect(guestMail).toContain("Billing Hotels BV");
    expect(guestMail).toContain("NL859371246B01");
    expect(guestMail).not.toContain("Old Copy BV");
  });

  test("a free-cancellation deadline shows with its time and zone; a past one is not called non-refundable", async () => {
    await db.query(`UPDATE reservations SET full_refund_until = '2099-03-11T14:00:00Z' WHERE id = $1`, [reservationIds[0]]);
    await db.query(`UPDATE reservations SET full_refund_until = '2000-01-01T00:00:00Z' WHERE id = $1`, [reservationIds[1]]);
    await sendBookingConfirmed(bookingId, deps());
    const html = sent.find((m) => m.to === guestEmail)!.html;
    expect(html).toContain("Free cancellation until Wed 11 Mar 2099, 15:00 (property's local time)");
    expect(html).toContain("Free cancellation period has passed");
    expect(html).not.toContain("Non-refundable");
  });

  test("a non-refundable room says so", async () => {
    await db.query(`UPDATE reservations SET cancellation_tier = 'non_refundable', full_refund_until = NULL WHERE id = $1`, [reservationIds[1]]);
    await sendBookingConfirmed(bookingId, deps());
    expect(sent.find((m) => m.to === guestEmail)!.html).toContain("Non-refundable");
  });

  test("cots, extra beds and infants are in both mails, with what is left to pay at the hotel", async () => {
    await db.query(
      `UPDATE reservations SET cots = 1, extra_beds = 1, infants = 1, pay_at_property_cents = 3750 WHERE id = $1`,
      [reservationIds[0]],
    );
    await sendBookingConfirmed(bookingId, deps());
    for (const mail of sent) {
      expect(mail.html).toContain("1 infant, 1 cot, 1 extra bed");
      expect(mail.html).toContain("To pay at the hotel (cots and extra beds)");
      expect(mail.html).toContain("€37.50");
    }
  });

  test("in testing mode a demo hotel's host mail goes to the guest", async () => {
    await db.query(`UPDATE properties SET is_demo = true WHERE id = $1`, [propertyId]);
    await sendBookingConfirmed(bookingId, deps({ testing: true }));
    expect(to()).toEqual([guestEmail, guestEmail]);
    expect(sent.map((m) => m.subject).sort()).toEqual(["Booking confirmed: Hotel <Test>", "New booking at Hotel <Test>"]);
  });

  const tracker = () => {
    const marked: string[] = [];
    const track: typeof trackMail = async ({ kind, to, html }) => ({
      html: `${html}<!--${kind}:${to}-->`,
      onSent: async () => {
        marked.push(`${kind}:${to}`);
      },
    });
    return { marked, track };
  };

  test("a confirmation is tracked per address with its kind, and marked sent", async () => {
    const { marked, track } = tracker();
    await sendBookingConfirmed(bookingId, deps({ track }));
    expect(sent.find((m) => m.to === guestEmail)!.html.endsWith(`<!--booking_confirmed_guest:${guestEmail}-->`)).toBe(true);
    for (const owner of ownerEmails) {
      expect(sent.find((m) => m.to === owner)!.html.endsWith(`<!--booking_new_host:${owner}-->`)).toBe(true);
    }
    expect(marked.sort()).toEqual([`booking_confirmed_guest:${guestEmail}`, ...ownerEmails.map((o) => `booking_new_host:${o}`)].sort());
  });

  test("an address whose transport failed is not marked sent, and the error still throws", async () => {
    const { marked, track } = tracker();
    const failing: NonNullable<SendDeps["transport"]> = async (m) => {
      if (m.to === ownerEmails[0]) throw new Error("smtp down");
      sent.push(m);
    };
    await expect(sendBookingConfirmed(bookingId, deps({ track, transport: failing }))).rejects.toThrow("smtp down");
    expect(marked).not.toContain(`booking_new_host:${ownerEmails[0]}`);
    expect(marked).toContain(`booking_confirmed_guest:${guestEmail}`);
    expect(marked).toContain(`booking_new_host:${ownerEmails[1]}`);
  });

  test("a cancellation is not tracked", async () => {
    const { marked, track } = tracker();
    await sendBookingCancelled(bookingId, { reservationIds: [reservationIds[0]], refundTotalCents: 10_300, cancelsBooking: false }, undefined, deps({ track }));
    expect(marked).toEqual([]);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.every((m) => !/<!--[a-z_]+:/.test(m.html))).toBe(true);
  });

  test("a partial cancellation mails exactly the cancelled room and refund", async () => {
    await sendBookingCancelled(bookingId, { reservationIds: [reservationIds[0]], refundTotalCents: 10_300, cancelsBooking: false }, undefined, deps());
    expect(to()).toEqual([guestEmail, ...ownerEmails].sort());
    for (const m of sent) {
      expect(m.html).toContain("Deluxe Double");
      expect(m.html).not.toContain("Garden Suite");
      expect(m.subject).toStartWith("Rooms cancelled");
    }
    expect(sent.find((m) => m.to === guestEmail)!.html).toContain("€103.00");
  });

  test("a cancellation whose refund Stripe refused tells the guest it is still owed", async () => {
    await sendBookingCancelled(bookingId, { reservationIds: [reservationIds[0]], refundTotalCents: 10_300, refundFailedCents: 10_300, cancelsBooking: false }, undefined, deps());
    const guest = sent.find((m) => m.to === guestEmail)!.html;
    expect(guest).toContain("We couldn't refund");
    expect(guest).toContain("€103.00");
    expect(guest).not.toContain("on its way");
  });

  test("an early departure refund mails the guest only, with what went and what didn't", async () => {
    await sendRefundIssued(
      bookingId,
      { reason: "early_departure", refunds: [{ amountCents: 10_000, status: "succeeded" }, { amountCents: 300, status: "failed" }] },
      undefined,
      deps(),
    );
    expect(to()).toEqual([guestEmail]);
    expect(sent[0].subject).toBe("Refund on its way: Hotel <Test>");
    expect(sent[0].html).toContain("€100.00");
    expect(sent[0].html).toContain("We couldn't refund");
    expect(sent[0].html).toContain("€3.00");
  });

  test("a deleted guest (0065) is never mailed; hosts still are, about a Former guest", async () => {
    await db.query(
      `UPDATE "user" SET first_name = '', last_name = '', email = 'deleted+' || id || '@invalid', deleted_at = now()
        WHERE id = (SELECT user_id FROM bookings WHERE id = $1)`,
      [bookingId],
    );
    await sendRefundIssued(bookingId, { reason: "goodwill", refunds: [{ amountCents: 5_000, status: "succeeded" }] }, undefined, deps());
    expect(sent).toHaveLength(0);
    await sendBookingCancelled(bookingId, { reservationIds: [reservationIds[0]], refundTotalCents: 0, cancelsBooking: false }, undefined, deps());
    expect(to()).toEqual([...ownerEmails].sort());
    for (const m of sent) {
      expect(m.html).toContain("Former guest");
      expect(m.html).not.toContain("@invalid");
    }
  });

  test("a retry mails only the refunds that went through, and nothing when none did", async () => {
    await sendRefundIssued(bookingId, { reason: "retry", refunds: [{ amountCents: 5_000, status: "failed" }] }, undefined, deps());
    expect(sent).toHaveLength(0);
    await sendRefundIssued(bookingId, { reason: "retry", refunds: [{ amountCents: 5_000, status: "succeeded" }, { amountCents: 900, status: "failed" }] }, undefined, deps());
    expect(sent).toHaveLength(1);
    expect(sent[0].html).toContain("€50.00");
    expect(sent[0].html).not.toContain("€9.00");
  });

  test("an oversold refund states the intent's total, which already includes tourist tax", async () => {
    // €400 of rooms + €12 tourist tax: the guest was charged (and refunded) €412.
    const intent = await one<{ id: string }>(
      `INSERT INTO booking_intents
         (user_id, property_id, check_in_date, check_out_date, status, hold_expires_at,
          snapshot, total_cents, tourist_tax_cents)
       SELECT b.user_id, $2, '2027-03-12', '2027-03-14', 'refunded_oversold', NOW(), '{}'::jsonb, 41200, 1200
         FROM bookings b WHERE b.id = $1
       RETURNING id`,
      [bookingId, propertyId],
    );
    await sendOversoldRefunded(intent.id, deps());
    expect(to()).toEqual([guestEmail]);
    expect(sent[0]!.html).toContain("€412.00");
    expect(sent[0]!.html).not.toContain("€424.00");
  });

  test("a failing sender is reported, never thrown", async () => {
    const reported: { error: unknown; kind: string }[] = [];
    const failing: SendDeps["transport"] = async () => {
      throw new Error("provider down");
    };
    await sendBookingCancelled(
      bookingId,
      { reservationIds, refundTotalCents: 0, cancelsBooking: true },
      (error, ctx) => reported.push({ error, kind: ctx.kind }),
      deps({ transport: failing }),
    );
    expect(reported).toHaveLength(1);
    expect(reported[0]!.kind).toBe("cancellation");
    expect((reported[0]!.error as Error).message).toBe("provider down");
  });

  test("a failed host lookup does not stop the guest's mail", async () => {
    const flaky = {
      query: (text: string, values?: unknown[]) => {
        if (text.includes("is_demo")) throw new Error("lookup failed");
        return db.query(text, values);
      },
    };
    await expect(sendBookingConfirmed(bookingId, deps({ db: flaky }))).rejects.toThrow("lookup failed");
    expect(to()).toEqual([guestEmail]);
  });

  test("a channel delivery failure goes to every owner and names the app and the booking", async () => {
    await db.query(`INSERT INTO app_installations (property_id, app_key, status, key_hash, key_last4, connected_at) VALUES ($1, 'siteminder', 'active', $2, 'abcd', NOW())`, [propertyId, `hash-${crypto.randomUUID()}`]);
    await sendChannelDeliveryFailed(bookingId, "Hotel <not> found", deps());
    expect(to()).toEqual([...ownerEmails].sort());
    expect(sent[0]!.subject).toBe(`Booking ${bookingReference(bookingId)} didn't reach SiteMinder`);
    expect(sent[0]!.html).toContain("Hotel &lt;not&gt; found");
    expect(sent[0]!.html).toContain("https://biz.test/dashboard/bookings/reservations");
  });

  test("a channel delivery failure is worded by what did not get there", async () => {
    const installation = (
      await db.query(
        `INSERT INTO app_installations (property_id, app_key, status, key_hash, key_last4, connected_at) VALUES ($1, 'siteminder', 'active', $2, 'abcd', NOW()) RETURNING id`,
        [propertyId, `hash-${crypto.randomUUID()}`],
      )
    ).rows[0] as { id: string };
    await db.query(
      `INSERT INTO app_booking_delivery (installation_id, booking_id, status, acknowledged_at) VALUES ($1, $2, 'needs_attention', NOW())`,
      [installation.id, bookingId],
    );
    await sendChannelDeliveryFailed(bookingId, null, deps());
    expect(sent[0]!.subject).toBe(`Change to booking ${bookingReference(bookingId)} didn't reach SiteMinder`);
    sent.length = 0;
    await db.query(`UPDATE bookings SET status = 'cancelled' WHERE id = $1`, [bookingId]);
    await sendChannelDeliveryFailed(bookingId, null, deps());
    expect(sent[0]!.subject).toBe(`Cancellation of booking ${bookingReference(bookingId)} didn't reach SiteMinder`);
  });
});
