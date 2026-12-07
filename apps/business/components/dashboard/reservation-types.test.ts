import { describe, expect, test } from "bun:test";

import { arrivingWithin, bucketReservations, type ReservationSummary } from "./reservation-types";

function booking(checkInDate: string): ReservationSummary {
  return {
    id: checkInDate,
    reference: checkInDate,
    guestName: "Guest",
    roomName: "Room",
    checkInDate,
    checkOutDate: checkInDate,
    guests: 2,
    status: "confirmed",
    totalCents: 0,
  };
}

describe("arrivingWithin", () => {
  test("counts arrivals from tomorrow up to and including the last day of the window", () => {
    const list = ["2026-11-30", "2026-12-01", "2026-12-30", "2026-12-31"].map(booking);
    expect(arrivingWithin(list, 30, "2026-11-30").map((r) => r.checkInDate)).toEqual(["2026-12-01", "2026-12-30"]);
  });
});

describe("bucketReservations: early departures", () => {
  const staying = (departedEarlyOn: string | null): ReservationSummary => ({
    ...booking("2026-12-01"),
    checkOutDate: "2026-12-08",
    status: "checked_in",
    departedEarlyOn,
  });

  test("a guest who left early checks out the morning after the last night, and is no longer in house", () => {
    const left = staying("2026-12-04");
    const on = bucketReservations([left], "2026-12-05");
    expect(on.checkOuts).toEqual([left]);
    expect(on.inHouse).toEqual([]);
    const later = bucketReservations([left], "2026-12-06");
    expect(later.checkOuts).toEqual([]);
    expect(later.inHouse).toEqual([]);
    expect(bucketReservations([left], "2026-12-08").checkOuts).toEqual([]);
  });

  test("a guest still staying is in house and checks out on the booked day", () => {
    const stay = staying(null);
    expect(bucketReservations([stay], "2026-12-05").inHouse).toEqual([stay]);
    expect(bucketReservations([stay], "2026-12-08").checkOuts).toEqual([stay]);
  });
});
