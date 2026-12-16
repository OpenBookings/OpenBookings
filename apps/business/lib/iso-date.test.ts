import { describe, expect, test } from "bun:test";
import { isIsoDate } from "./iso-date";

describe("isIsoDate", () => {
  test("a real day passes", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2028-02-29")).toBe(true);
  });

  test("a day that does not exist fails", () => {
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("9999-99-99")).toBe(false);
    expect(isIsoDate("2026-02-29")).toBe(false);
  });

  test("anything not shaped like YYYY-MM-DD fails", () => {
    expect(isIsoDate("2026-2-28")).toBe(false);
    expect(isIsoDate("")).toBe(false);
    expect(isIsoDate(undefined)).toBe(false);
    expect(isIsoDate(20260228)).toBe(false);
  });
});
