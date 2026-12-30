import { describe, expect, test } from "bun:test";
import { goodwillAmounts } from "./goodwill-amount";

describe("goodwillAmounts", () => {
  test("reads what the host typed as cents; an empty field is nothing", () => {
    const read = (roomPrice: string, touristTax: string) => goodwillAmounts.parse({ roomPrice, touristTax });
    expect(read("12,50", "")).toEqual({ roomPriceCents: 1250, touristTaxCents: 0 });
    expect(read("", "70.80")).toEqual({ roomPriceCents: 0, touristTaxCents: 7080 });
    expect(read(" 12.5 ", "3")).toEqual({ roomPriceCents: 1250, touristTaxCents: 300 });
    expect(read("0", "1")).toEqual({ roomPriceCents: 0, touristTaxCents: 100 });
  });

  test("rejects nothing at all, and one bad amount beside a good one", () => {
    for (const nothing of ["", "0", "0,00"]) {
      expect(goodwillAmounts.safeParse({ roomPrice: nothing, touristTax: nothing }).success).toBe(false);
    }
    for (const bad of ["-1", "12.505", "1.234,50", "abc", "1e3", "NaN", "Infinity"]) {
      expect(goodwillAmounts.safeParse({ roomPrice: bad, touristTax: "5" }).success).toBe(false);
      expect(goodwillAmounts.safeParse({ roomPrice: "5", touristTax: bad }).success).toBe(false);
    }
  });

  test("rejects anything that isn't two texts: a number got past the type system", () => {
    for (const bad of [12.5, Number.NaN, null, undefined, {}]) {
      expect(goodwillAmounts.safeParse({ roomPrice: bad, touristTax: "5" }).success).toBe(false);
    }
    for (const bad of ["20", null, undefined, {}]) {
      expect(goodwillAmounts.safeParse(bad).success).toBe(false);
    }
  });
});
