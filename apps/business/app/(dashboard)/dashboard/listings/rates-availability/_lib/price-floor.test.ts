import { describe, expect, test } from "bun:test";
import { NIGHT_PRICE_ABOVE_ZERO, parseNightPrice } from "./price-floor";

describe("parseNightPrice", () => {
  test("refuses a zero price, however it is typed", () => {
    for (const text of ["0", "0.00", "0,0"]) {
      expect(parseNightPrice(text)).toEqual({ ok: false, error: NIGHT_PRICE_ABOVE_ZERO });
    }
  });

  test("reads a real price into cents", () => {
    expect(parseNightPrice("0.01")).toEqual({ ok: true, cents: 1 });
    expect(parseNightPrice("89,50")).toEqual({ ok: true, cents: 8950 });
  });

  test("keeps parseEuroInput's own messages", () => {
    expect(parseNightPrice("abc")).toMatchObject({ ok: false, error: "Enter an amount like 89 or 89.50" });
  });
});
