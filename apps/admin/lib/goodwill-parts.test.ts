import { describe, expect, test } from "bun:test";
import { goodwillParts } from "./goodwill-parts";

describe("goodwillParts", () => {
  test("reads the two amounts staff typed as cents; blank is nothing", () => {
    const read = (roomPrice: string, touristTax: string) => goodwillParts({ roomPrice, touristTax });
    expect(read("12,50", "")).toEqual({ roomPriceCents: 1250, touristTaxCents: 0 });
    expect(read("", "70.80")).toEqual({ roomPriceCents: 0, touristTaxCents: 7080 });
    expect(read("0", "1")).toEqual({ roomPriceCents: 0, touristTaxCents: 100 });
  });

  test("null for nothing at all, and for one bad amount beside a good one", () => {
    for (const nothing of ["", "0"]) expect(goodwillParts({ roomPrice: nothing, touristTax: nothing })).toBeNull();
    for (const bad of ["-1", "abc", "12.505", 12.5, null, undefined]) {
      expect(goodwillParts({ roomPrice: bad, touristTax: "5" })).toBeNull();
      expect(goodwillParts({ roomPrice: "5", touristTax: bad })).toBeNull();
    }
  });

  test("null for anything that isn't two texts", () => {
    for (const bad of ["20", 20, null, undefined, {}]) expect(goodwillParts(bad)).toBeNull();
  });
});
