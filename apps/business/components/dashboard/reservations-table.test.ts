import { describe, expect, test } from "bun:test";
import { formatStayDate } from "./reservations-table";

describe("formatStayDate", () => {
  const now = new Date("2026-12-16T12:00:00Z");

  test("a stay date is the calendar day, whatever the browser's timezone", () => {
    const tz = process.env.TZ;
    try {
      // West of UTC, `new Date("2026-12-07")` is still 6 December locally.
      process.env.TZ = "America/New_York";
      expect(formatStayDate("2026-12-07", now)).toBe("7 Dec");
      process.env.TZ = "Pacific/Kiritimati";
      expect(formatStayDate("2026-12-07", now)).toBe("7 Dec");
    } finally {
      process.env.TZ = tz;
    }
  });

  test("a day in another year carries its year", () => {
    expect(formatStayDate("2025-06-02", now)).toBe("2 Jun 2025");
  });
});
