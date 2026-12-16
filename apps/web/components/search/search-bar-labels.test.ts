import { describe, expect, test } from "bun:test";
import { compactDateRange, compactGuests, shortDate } from "./search-bar-labels";

describe("shortDate", () => {
  test("shows the day the string names, in any time zone", () => {
    expect(shortDate("2026-12-28")).toBe("28 Dec");
    expect(shortDate("2027-01-01")).toBe("1 Jan");
  });
});

describe("compactDateRange", () => {
  test("asks for dates when there are none", () => {
    expect(compactDateRange("", "")).toBe("Add dates");
  });
  test("shows an open range while check-out is missing", () => {
    expect(compactDateRange("2026-12-28", "")).toBe("28 Dec –");
  });
  test("names the month once within a month", () => {
    expect(compactDateRange("2026-12-28", "2026-12-31")).toBe("28–31 Dec");
  });
  test("names both months across a month or a year", () => {
    expect(compactDateRange("2026-12-28", "2027-01-02")).toBe("28 Dec – 2 Jan");
    expect(compactDateRange("2026-01-28", "2027-01-30")).toBe("28 Jan – 30 Jan");
  });
});

describe("compactGuests", () => {
  test("counts adults and children as guests, leaving one room unsaid", () => {
    expect(compactGuests(1, 0, 0, 1)).toBe("1 guest");
    expect(compactGuests(2, 1, 0, 1)).toBe("3 guests");
  });
  test("adds infants and more than one room", () => {
    expect(compactGuests(2, 1, 1, 2)).toBe("3 guests + 1 infant · 2 rooms");
    expect(compactGuests(2, 0, 2, 1)).toBe("2 guests + 2 infants");
  });
});
