import { describe, expect, test } from "bun:test";
import { formatStayDate, formatStayRange, stayShowsYear } from "./stay-dates";

const today = "2026-12-16";

describe("formatStayDate", () => {
  test("weekday, day, short month; no commas", () => {
    expect(formatStayDate("2026-12-18", { today })).toBe("Fri 18 Dec");
    expect(formatStayDate("2026-09-04", { today })).toBe("Fri 4 Sep");
  });

  test("the year only when it isn't this year, or always when asked", () => {
    expect(formatStayDate("2027-01-02", { today })).toBe("Sat 2 Jan 2027");
    expect(formatStayDate("2026-12-18", { today, withYear: "always" })).toBe("Fri 18 Dec 2026");
    expect(formatStayDate("2027-01-02", { today, withYear: "never" })).toBe("Sat 2 Jan");
  });

  test("without the weekday", () => {
    expect(formatStayDate("2026-12-18", { today, weekday: false })).toBe("18 Dec");
  });

  test("the calendar date, whatever the zone: a date is read as UTC midnight", () => {
    expect(formatStayDate("2026-01-01", { today: "2026-06-01" })).toBe("Thu 1 Jan");
    expect(formatStayDate("2026-12-31", { today: "2026-06-01" })).toBe("Thu 31 Dec");
  });

  test("today defaults to the current UTC date", () => {
    const now = new Date().toISOString().slice(0, 10);
    expect(formatStayDate(now)).not.toMatch(/\d{4}$/);
  });
});

describe("formatStayRange", () => {
  test("full", () => {
    expect(formatStayRange("2026-12-18", "2026-12-20", { today })).toBe("Fri 18 Dec – Sun 20 Dec");
  });

  test("short: one month once, an unspaced dash; across months a spaced one", () => {
    expect(formatStayRange("2026-12-18", "2026-12-20", { today, length: "short" })).toBe("18–20 Dec");
    expect(formatStayRange("2027-01-30", "2027-02-02", { today: "2027-01-10", length: "short" })).toBe("30 Jan – 2 Feb");
  });

  test("across New Year: the year on both ends", () => {
    expect(formatStayRange("2026-12-30", "2027-01-02", { today })).toBe("Wed 30 Dec 2026 – Sat 2 Jan 2027");
    expect(formatStayRange("2026-12-30", "2027-01-02", { today, length: "short" })).toBe("30 Dec 2026 – 2 Jan 2027");
  });

  test("a stay entirely in another year carries it too", () => {
    expect(formatStayRange("2027-03-04", "2027-03-06", { today })).toBe("Thu 4 Mar 2027 – Sat 6 Mar 2027");
    expect(formatStayRange("2027-03-04", "2027-03-06", { today, length: "short" })).toBe("4–6 Mar 2027");
  });

  test("always (emails) and never (narrow fields)", () => {
    expect(formatStayRange("2026-01-04", "2026-01-06", { today: "2026-01-01", withYear: "always" })).toBe(
      "Sun 4 Jan 2026 – Tue 6 Jan 2026",
    );
    expect(formatStayRange("2026-12-30", "2027-01-02", { today, length: "short", withYear: "never" })).toBe("30 Dec – 2 Jan");
  });
});

test("stayShowsYear", () => {
  expect(stayShowsYear("2026-12-18", "2026-12-20", today)).toBe(false);
  expect(stayShowsYear("2026-12-30", "2027-01-02", today)).toBe(true);
  expect(stayShowsYear("2025-12-30", "2026-01-02", today)).toBe(true);
});
