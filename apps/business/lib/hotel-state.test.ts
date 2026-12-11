import { describe, expect, test } from "bun:test";
import { loadHotelState } from "./hotel-state";

const current = { propertyId: "p1", organizationId: "o1" };

describe("loadHotelState", () => {
  test("reads whether the current hotel is live", async () => {
    const seen: unknown[][] = [];
    const queryOne = async <T,>(_text: string, values?: unknown[]) => {
      seen.push(values ?? []);
      return { live: false, has_bookings: false } as T;
    };
    expect(await loadHotelState(current, queryOne)).toEqual({ live: false, hasBookings: false });
    expect(seen[0]).toEqual(["p1", "o1"]);
  });

  test("no hotel, or a hotel gone missing, flags nothing", async () => {
    const none = async <T,>() => null as T | null;
    expect(await loadHotelState(null, none)).toEqual({ live: true, hasBookings: true });
    expect(await loadHotelState(current, none)).toEqual({ live: true, hasBookings: true });
  });
});
