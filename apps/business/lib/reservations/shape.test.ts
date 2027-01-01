import { describe, expect, test } from "bun:test";
import { UNKNOWN_RULES_LINE } from "@openbookings/pricing";
import { displayStatus, toGuestContact, toHostReservation, type HostReservationRow } from "./shape";

const room = (id: string, extra: Partial<HostReservationRow["rooms"][number]> = {}): HostReservationRow["rooms"][number] => ({
  reservation_id: id,
  room_name: "Deluxe",
  cancellation_tier: "flex",
  check_in_at: "2031-11-10T14:00:00+00:00",
  full_refund_until: "2031-11-09T14:00:00+00:00",
  nights: [
    { date: "2031-11-10", priceCents: 10000, touristTaxCents: 325 },
    { date: "2031-11-11", priceCents: 10000, touristTaxCents: 325 },
  ],
  cancelled_at: null,
  ...extra,
});

const row = (extra: Partial<HostReservationRow> = {}): HostReservationRow => ({
  booking_id: "b0000000-0000-4000-8000-000000000011",
  status: "confirmed",
  check_in_date: "2031-11-10",
  check_out_date: "2031-11-12",
  guest_name: "Emma de Vries",
  guests: 2,
  active_guests: 2,
  adults: 2,
  children: 0,
  infants: 0,
  cots: 0,
  extra_beds: 0,
  pay_at_property_cents: 0,
  total_cents: 20650,
  timezone: "Europe/Amsterdam",
  check_in_time: "15:00",
  check_in_until: "22:00",
  check_out_time: "11:00",
  departed_early_on: null,
  confirmed_at: "2031-10-01T10:00:00+00:00",
  refunded_cents: 0,
  taken_room_price_cents: 0,
  taken_tourist_tax_cents: 0,
  unsettled_refunds: 0,
  rooms: [room("r1"), room("r2", { room_name: "Suite" })],
  ...extra,
});

const NOW = new Date("2031-11-01T10:00:00Z");

describe("toHostReservation", () => {
  test("the reservation itself carries no guest contact details", () => {
    const r = toHostReservation(row(), NOW) as Record<string, unknown>;
    expect("guestPhone" in r).toBe(false);
    expect("guestAddress" in r).toBe(false);
  });

  test("a confirmed booking ahead: its rooms, policy and what the host can do", () => {
    const r = toHostReservation(row(), NOW);
    expect(r.reference).toBe("OB-B000-0000");
    expect(r.roomName).toBe("Deluxe + Suite");
    // Every night's price and tourist tax, to the cent: 2 rooms × (2 × €103.25).
    expect(r.totalCents).toBe(41300);
    expect(r.actions).toEqual(["cancel", "goodwill_refund"]);
    expect(r.refundCancels).toBe(true);
    expect(r.rooms[0]).toMatchObject({ reservationId: "r1", tierLabel: "Flex", paidCents: 20650, cancelledAt: null });
    expect(r.rooms[0].policyLines[0]).toBe("Free cancellation until Sun 9 Nov 2031, 15:00.");
  });

  test("rules this release doesn't know: the rooms show, without actions and without a rule", () => {
    const unknown = { policy_version: "annex-b-2099-rev9" };
    const r = toHostReservation(row({ rooms: [room("r1", unknown), room("r2", unknown)] }), NOW);
    expect(r.rooms.map((x) => x.paidCents)).toEqual([20650, 20650]);
    expect(r.rooms[0].policyLines).toEqual([UNKNOWN_RULES_LINE]);
    expect(r.noShowLine).toBe(UNKNOWN_RULES_LINE);
    expect(r.actions).toEqual([]);
    expect(r.timeline.steps.map((s) => s.label)).toEqual(["Booked", "Today", "Check-in", "Check-out"]);
    expect(r.timeline.steps.at(-1)?.detail).toBe(UNKNOWN_RULES_LINE);
    expect(r.timeline.headline.sentence).toBe("Check-in from Mon 10 Nov, 15:00.");
  });

  test("the no-show and policy lines follow the rules each room was booked under", () => {
    expect(toHostReservation(row(), NOW).noShowLine).toBe("The guest gets the tourist tax back. The room price isn't refunded.");
    const kept = (r: HostReservationRow["rooms"][number]) => ({ ...r, nights: r.nights.map((n) => ({ ...n, unstayedTaxCents: 325 })) });
    expect(toHostReservation(row({ rooms: [kept(room("r1"))] }), NOW).noShowLine).toBe(
      "The room price isn't refunded, and neither is tourist tax your town charges on nights paid for but not stayed.",
    );
    const old = toHostReservation(row({ rooms: [room("r1", { policy_version: "annex-b-2026-10-30-rev3" })] }), NOW);
    expect(old.noShowLine).toBe("The guest gets no refund, tourist tax included.");
    expect(old.rooms[0].policyLines).toContain("If you leave early, the next 7 nights are charged and any nights after that are refunded.");
    expect(toHostReservation(row({ rooms: [room("r1"), kept(room("r2"))] }), NOW).noShowLine).toBe(
      "The room price isn't refunded. Tourist tax goes back as each room's rules say.",
    );
  });

  test("the party by age band, and what the hotel prepares and collects", () => {
    const r = toHostReservation(row({ guests: 3, adults: 2, children: 1, infants: 1, cots: 1, extra_beds: 1, pay_at_property_cents: 17550 }), NOW);
    expect(r.partyLabel).toBe("2 adults, 1 child, 1 infant");
    expect(r.extrasLabel).toBe("1 cot · 1 extra bed");
    expect(r.atHotelCents).toBe(17550);
    const plain = toHostReservation(row(), NOW);
    expect(plain.partyLabel).toBe("2 adults");
    expect(plain.extrasLabel).toBeNull();
    expect(plain.atHotelCents).toBe(0);
  });

  test("what is left to refund, per part", () => {
    const taken = (roomPrice: number, tax: number) =>
      toHostReservation(row({ taken_room_price_cents: roomPrice, taken_tourist_tax_cents: tax }), NOW).refundLeft;
    expect(taken(0, 0)).toEqual({ roomPriceCents: 40_000, touristTaxCents: 1_300 });
    expect(taken(0, 650)).toEqual({ roomPriceCents: 40_000, touristTaxCents: 650 });
    expect(taken(40_500, 0)).toEqual({ roomPriceCents: 0, touristTaxCents: 800 });
    expect(toHostReservation(row(), NOW).rooms[0].touristTaxCents).toBe(650);
  });

  test("completed shows as checked out", () => {
    expect(toHostReservation(row({ status: "completed" }), NOW).status).toBe("checked_out");
  });

  test("a confirmed or checked-in stay shows as checked out once check-out has passed in the hotel's zone", () => {
    // Check-out is 11:00 in Amsterdam on 12 Nov: 10:00 UTC.
    const before = new Date("2031-11-12T09:59:00Z");
    const after = new Date("2031-11-12T10:00:00Z");
    expect(toHostReservation(row({ status: "confirmed" }), before).status).toBe("confirmed");
    expect(toHostReservation(row({ status: "confirmed" }), after).status).toBe("checked_out");
    expect(toHostReservation(row({ status: "checked_in" }), before).status).toBe("checked_in");
    expect(toHostReservation(row({ status: "checked_in" }), after).status).toBe("checked_out");
    expect(displayStatus({ status: "confirmed", check_out_date: "2031-11-12", check_out_time: null, timezone: "Europe/Amsterdam" }, after)).toBe(
      "checked_out",
    );
  });

  test("cancelled and no-show stays keep their status after check-out", () => {
    const after = new Date("2031-11-13T10:00:00Z");
    expect(toHostReservation(row({ status: "no_show" }), after).status).toBe("no_show");
    expect(toHostReservation(row({ status: "cancelled" }), after).status).toBe("cancelled");
  });

  test("after the arrival window closes the host can mark a no-show", () => {
    expect(toHostReservation(row(), new Date("2031-11-10T22:30:00Z")).actions).toContain("mark_no_show");
  });

  test("a booking that already left early can't record a second departure", () => {
    const r = toHostReservation(row({ status: "checked_in", departed_early_on: "2031-11-10" }), new Date("2031-11-11T08:00:00Z"));
    expect(r.actions).not.toContain("record_early_departure");
  });

  test("a refund that hasn't gone through is flagged", () => {
    expect(toHostReservation(row({ unsettled_refunds: 1 }), NOW).refundIssue).toBe(true);
  });

  test("a cut-off after midnight keeps the no-show button away until it passes", () => {
    const r = row({ check_in_until: "01:00" });
    expect(toHostReservation(r, new Date("2031-11-10T22:30:00Z")).actions).not.toContain("mark_no_show");
    expect(toHostReservation(r, new Date("2031-11-11T00:30:00Z")).actions).toContain("mark_no_show");
  });

  test("from check-in time a refund leaves the booking as it is", () => {
    expect(toHostReservation(row(), new Date("2031-11-10T14:00:00Z")).refundCancels).toBe(false);
  });

  test("goodwill is still possible on a no-show", () => {
    expect(toHostReservation(row({ status: "no_show" }), new Date("2031-11-12T10:00:00Z")).actions).toEqual(["goodwill_refund"]);
  });
});

describe("toGuestContact", () => {
  test("contact details the guest shared; none means null", () => {
    expect(
      toGuestContact({
        guest_phone: "+31 6 1234 5678",
        guest_address: { line1: "Oudegracht 1", line2: null, postal_code: "3511 AA", city: "Utrecht", country: "NL" },
      }),
    ).toEqual({ phone: "+31 6 1234 5678", address: ["Oudegracht 1", "3511 AA Utrecht", "Netherlands"] });
    expect(toGuestContact({ guest_phone: null, guest_address: null })).toEqual({ phone: null, address: null });
  });
});

describe("refunds outside OpenBookings", () => {
  test("each is a line of its own, with its split once explained, and counts as refunded", () => {
    const r = toHostReservation(
      row({
        refunded_cents: 15050,
        outside_refunds: [
          { source: "stripe_dashboard", amount_cents: 5050, at: "2031-11-02T09:00:00+00:00", room_price_cents: null, tourist_tax_cents: null },
          { source: "dispute", amount_cents: 10000, at: "2031-11-05T09:00:00+00:00", room_price_cents: 9400, tourist_tax_cents: 600 },
        ],
      }),
      NOW,
    );
    expect(r.outsideRefunds).toEqual([
      { kind: "refund", amountCents: 5050, at: "2031-11-02T09:00:00+00:00", split: null },
      { kind: "dispute", amountCents: 10000, at: "2031-11-05T09:00:00+00:00", split: { roomPriceCents: 9400, touristTaxCents: 600 } },
    ]);
    // What is left to refund comes off everything refunded, outside included.
    expect(r.totalCents - r.refundedCents).toBe(26250);
  });

  test("a booking without any has none", () => {
    expect(toHostReservation(row(), NOW).outsideRefunds).toEqual([]);
  });
});
