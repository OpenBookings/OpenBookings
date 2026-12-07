import { describe, expect, test } from "bun:test";
import { booking, ctx, facts, ok } from "../test-fixtures";
import { deriveGuests } from "./guests";

const SEPT = { from: "2026-09-01", to: "2026-09-30" };
const from = (country: string, count: number, over = {}) =>
  Array.from({ length: count }, () => booking({ guestCountry: country, ...over }));

describe("deriveGuests", () => {
  test("a country is named only with five distinct guests behind it", () => {
    const f = facts([
      ...from("NL", 6),
      // Five bookings, one guest: naming Japan would name the guest.
      ...from("JP", 5, { guestKey: "one-regular" }),
      ...from("DE", 4),
    ]);
    expect(ok(deriveGuests(ctx(f, SEPT)).countries)).toEqual([
      { key: "NL", label: "Netherlands", value: 6, sharePct: 40 },
      { key: "OTHER", label: "Other", value: 9, sharePct: 60 },
    ]);
  });

  test("at most five countries are named; the rest join Other", () => {
    const f = facts(["NL", "BE", "DE", "GB", "FR", "US", "IT"].flatMap((c, i) => from(c, 12 - i)));
    const rows = ok(deriveGuests(ctx(f, SEPT)).countries);
    expect(rows.map((r) => r.key)).toEqual(["NL", "BE", "DE", "GB", "FR", "OTHER"]);
    expect(rows.at(-1)!.value).toBe(7 + 6);
    expect(rows.reduce((t, r) => t + r.value, 0)).toBe(63);
  });

  test("the page declines entirely below five distinct guests", () => {
    const f = facts(from("NL", 8, { guestKey: "one-regular" }));
    const view = deriveGuests(ctx(f, SEPT));
    expect(view.countries).toEqual({ ok: false, reason: "below-minimum", basis: "booking", needed: 5, have: 1 });
    expect(view.groupTypes).toMatchObject({ ok: false, reason: "below-minimum" });
  });

  test("in a closed set, one folded group would be named by elimination, so a second joins it", () => {
    const f = facts([
      ...from("NL", 6, { adults: 2 }),
      ...from("NL", 5, { adults: 1 }),
      ...from("NL", 2, { adults: 2, children: 1 }),
    ]);
    // Family alone as Other would be readable as "2 family bookings". Solo, the next smallest, joins it.
    expect(ok(deriveGuests(ctx(f, SEPT)).groupTypes).map((r) => [r.key, r.value])).toEqual([
      ["couple", 6], ["OTHER", 7],
    ]);
  });

  test("party segments say who is in the booking, never a relationship", () => {
    const f = facts([
      ...from("NL", 6, { adults: 1 }),
      ...from("NL", 6, { adults: 2 }),
      ...from("NL", 6, { adults: 4 }),
      ...from("NL", 6, { adults: 2, children: 1 }),
    ]);
    expect(ok(deriveGuests(ctx(f, SEPT)).groupTypes).map((r) => r.label).sort()).toEqual(
      ["1 adult", "2 adults", "3+ adults", "With children"],
    );
  });

  test("Other itself is never backed by fewer than five guests", () => {
    const f = facts([...from("NL", 7), ...from("BE", 6), ...from("DE", 2)]);
    // DE alone would leave Other at 2 guests. BE joins it.
    expect(ok(deriveGuests(ctx(f, SEPT)).countries).map((r) => [r.key, r.value])).toEqual([
      ["NL", 7], ["OTHER", 8],
    ]);
  });

  test("when everything must fold, the whole population is Other", () => {
    const f = facts([...from("NL", 4), ...from("BE", 3)]);
    expect(ok(deriveGuests(ctx(f, SEPT)).countries).map((r) => [r.key, r.value])).toEqual([["OTHER", 7]]);
  });

  test("cancelled bookings brought nobody and are counted nowhere", () => {
    const f = facts([
      ...from("NL", 6, { adults: 2 }),
      ...from("NL", 6, { adults: 4, status: "cancelled", cancelledAt: "2026-09-02T10:00:00.000Z" }),
    ]);
    const view = deriveGuests(ctx(f, SEPT));
    expect(ok(view.countries)[0].value).toBe(6);
    expect(ok(view.medianPartySize).value).toBe(2);
    expect(view.medianPartySize).toMatchObject({ sample: 6 });
  });

  test("returning is judged against all history, not the period", () => {
    const f = facts([
      booking({ guestKey: "regular", createdAt: "2025-05-01T10:00:00.000Z", checkIn: "2025-06-01" }),
      booking({ guestKey: "regular" }),
      booking(), booking(), booking(),
    ]);
    expect(ok(deriveGuests(ctx(f, SEPT)).returning).value).toBe(25);
  });

  test("an empty period has no answer, not zero guests of size NaN", () => {
    const view = deriveGuests(ctx(facts([]), SEPT));
    expect(ok(view.returning).value).toBeNull();
    expect(ok(view.medianPartySize).value).toBeNull();
  });
});

describe("deriveGuests guest window", () => {
  test("facts without guest details are left out of every guest widget", () => {
    const f = facts([
      ...from("NL", 6),
      ...from("", 20, { hasGuestDetails: false, guestKey: "", adults: 0, children: 0 }),
    ]);
    const view = deriveGuests(ctx(f, SEPT));
    expect(ok(view.countries)).toEqual([{ key: "NL", label: "Netherlands", value: 6, sharePct: 100 }]);
    expect(view.countries).toMatchObject({ ok: true, sample: 6 });
  });

  test("a guest whose earlier stay has no guest details counts as new", () => {
    const early = booking({ guestKey: "g1", checkIn: "2026-01-10", checkOut: "2026-01-12", createdAt: "2026-01-01T10:00:00Z", hasGuestDetails: false });
    const later = booking({ guestKey: "g1", checkIn: "2026-09-10", checkOut: "2026-09-12", createdAt: "2026-09-01T10:00:00Z" });
    const view = deriveGuests(ctx(facts([early, later]), SEPT));
    expect(ok(view.returning).value).toBe(0);
  });

  test("windowStart is reported", () => {
    const f = facts(from("NL", 6));
    expect(deriveGuests({ ...ctx(f, SEPT), guestWindowStart: "2024-11-23" }).windowStart).toBe("2024-11-23");
    expect(deriveGuests(ctx(f, SEPT)).windowStart).toBeNull();
  });

  test("an unknown country is labelled Unknown", () => {
    const f = facts([...from("ZZ", 6), ...from("NL", 6)]);
    expect(ok(deriveGuests(ctx(f, SEPT)).countries).map((r) => r.label).sort()).toEqual(["Netherlands", "Unknown"]);
  });
});
