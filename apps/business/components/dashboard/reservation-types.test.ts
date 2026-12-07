import { describe, expect, test } from "bun:test";

import { arrivingWithin, type ReservationSummary } from "./reservation-types";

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
