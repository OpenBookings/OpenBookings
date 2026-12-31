import { describe, expect, test } from "bun:test";
import { goodwillRefund } from "./goodwill-amount";

describe("goodwillRefund", () => {
  test("reads the room price the host typed as cents; an empty field is nothing", () => {
    const read = (roomPrice: string, touristTax: boolean) => goodwillRefund.parse({ roomPrice, touristTax });
    expect(read("12,50", false)).toEqual({ roomPriceCents: 1250, touristTax: false });
    expect(read(" 12.5 ", true)).toEqual({ roomPriceCents: 1250, touristTax: true });
    expect(read("", true)).toEqual({ roomPriceCents: 0, touristTax: true });
    expect(read("0", true)).toEqual({ roomPriceCents: 0, touristTax: true });
  });

  test("rejects nothing at all, and a bad room price beside a ticked tourist tax", () => {
    for (const nothing of ["", "0", "0,00"]) {
      expect(goodwillRefund.safeParse({ roomPrice: nothing, touristTax: false }).success).toBe(false);
    }
    for (const bad of ["-1", "12.505", "1.234,50", "abc", "1e3", "NaN", "Infinity"]) {
      expect(goodwillRefund.safeParse({ roomPrice: bad, touristTax: true }).success).toBe(false);
    }
  });

  test("rejects what got past the type system: a room price that isn't text, a tourist tax that isn't yes or no", () => {
    for (const bad of [12.5, Number.NaN, null, undefined, {}]) {
      expect(goodwillRefund.safeParse({ roomPrice: bad, touristTax: true }).success).toBe(false);
    }
    for (const bad of ["5", "", 1, null, undefined]) {
      expect(goodwillRefund.safeParse({ roomPrice: "5", touristTax: bad }).success).toBe(false);
    }
    for (const bad of ["20", null, undefined, {}]) expect(goodwillRefund.safeParse(bad).success).toBe(false);
  });
});
