import { describe, expect, test } from "bun:test";
import { UNKNOWN_RULES_LINE } from '@openbookings/pricing';
import { toGuestBooking, type GuestBookingRow } from "./shape";

const room = (id: string, extra: Partial<GuestBookingRow["rooms"][number]> = {}): GuestBookingRow["rooms"][number] => ({
  reservation_id: id,
  room_name: "Deluxe",
  cancellation_tier: "flex",
  check_in_at: "2031-11-10T14:00:00+00:00",
  full_refund_until: "2031-11-09T14:00:00+00:00",
  nights: [
    { date: "2031-11-10", priceCents: 18500, touristTaxCents: 300 },
    { date: "2031-11-11", priceCents: 18500, touristTaxCents: 300 },
  ],
  cancelled_at: null,
  ...extra,
});

const row = (extra: Partial<GuestBookingRow> = {}): GuestBookingRow => ({
  booking_id: "b0000000-0000-4000-8000-000000000011",
  status: "confirmed",
  check_in_date: "2031-11-10",
  check_out_date: "2031-11-12",
  property_name: "Terme di Saturnia",
  city: "Saturnia",
  timezone: "Europe/Rome",
  check_in_time: "15:00",
  check_out_time: "11:00",
  check_in_until: null,
  confirmed_at: "2031-10-01T10:00:00+00:00",
  refunded_cents: 0,
  rooms: [room("r1"), room("r2")],
  ...extra,
});

const NOW = new Date("2031-11-01T10:00:00Z");

describe("toGuestBooking", () => {
  test("a confirmed booking: each room's policy, and it can be cancelled", () => {
    const b = toGuestBooking(row(), NOW);
    expect(b.reference).toBe("OB-B000-0000");
    expect(b.canCancel).toBe(true);
    expect(b.rooms).toHaveLength(2);
    expect(b.rooms[0]).toMatchObject({ tierLabel: "Flex", paidCents: 37600, cancelledAt: null });
    expect(b.timeline.steps[0].label).toBe("Booked");
    expect(b.rooms[0].cancelHint).toBe("Full refund until Sun 9 Nov, 15:00.");
    expect(b.cancelHint).toBe("Full refund until Sun 9 Nov, 15:00.");
    expect(b.totalPaidCents).toBe(75200);
  });

  test("rules this release doesn't know: the rooms show, nothing can be cancelled and no rule is stated", () => {
    const unknown = { policy_version: 'annex-b-2099-rev9' };
    const b = toGuestBooking(row({ rooms: [room('r1', unknown), room('r2', unknown)] }), NOW);
    expect(b.rooms.map((r) => r.paidCents)).toEqual([37600, 37600]);
    expect(b.canCancel).toBe(false);
    expect(b.cancelHint).toBe(UNKNOWN_RULES_LINE);
    expect(b.timeline.steps.map((s) => s.label)).toEqual(['Booked', 'Today', 'Check-in', 'Check-out']);
    expect(b.timeline.steps.at(-1)?.detail).toBe(UNKNOWN_RULES_LINE);
    expect(b.timeline.headline.sentence).toBe('Check in from Mon 10 Nov, 15:00.');
  });

  test("cots, extra beds and infants show on the room, and what is owed at the hotel on the booking", () => {
    const b = toGuestBooking(
      row({
        rooms: [
          room("r1", { cots: 1, extra_beds: 1, infants: 1, pay_at_property_cents: "3750" }),
          room("r2", { cots: 1, pay_at_property_cents: 1500, cancelled_at: "2031-10-20T10:00:00+00:00" }),
        ],
      }),
      NOW,
    );
    expect(b.rooms[0]).toMatchObject({ extras: "1 cot · 1 extra bed · 1 infant", payAtPropertyCents: 3750 });
    // The cancelled room's cot is no longer owed; nothing at the hotel is in what was paid.
    expect(b.payAtPropertyCents).toBe(3750);
    expect(b.totalPaidCents).toBe(75200);
    expect(toGuestBooking(row(), NOW)).toMatchObject({ payAtPropertyCents: 0 });
    expect(toGuestBooking(row(), NOW).rooms[0].extras).toBeNull();
  });

  test("odd cents add up exactly, and the refunded amount comes through as cents", () => {
    const b = toGuestBooking(
      row({
        refunded_cents: "19862",
        rooms: [
          room("r1", {
            nights: [
              { date: "2031-11-10", priceCents: 9325, touristTaxCents: 606 },
              { date: "2031-11-11", priceCents: 9325, touristTaxCents: 606 },
            ],
          }),
        ],
      }),
      NOW,
    );
    expect(b.rooms[0]!.paidCents).toBe(19862);
    expect(b.totalPaidCents).toBe(19862);
    expect(b.refundedCents).toBe(19862);
  });

  test("past the deadline, cancelling keeps the room price", () => {
    const b = toGuestBooking(row(), new Date("2031-11-09T15:00:00Z"));
    expect(b.cancelHint).toBe("The room price isn't refunded. Tourist tax is.");
  });

  test("a cancelled booking can't be cancelled again", () => {
    expect(toGuestBooking(row({ status: "cancelled" }), NOW).canCancel).toBe(false);
  });

  test("once the stay is over there is nothing to cancel", () => {
    expect(toGuestBooking(row(), new Date("2031-11-13T10:00:00Z")).canCancel).toBe(false);
  });

  test("after check-in time the guest can no longer cancel here", () => {
    expect(toGuestBooking(row(), new Date("2031-11-10T15:00:00Z")).canCancel).toBe(false);
  });
});
