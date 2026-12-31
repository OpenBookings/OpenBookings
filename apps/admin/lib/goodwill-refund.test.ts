import { describe, expect, test } from "bun:test";
import { goodwillRefund } from "./goodwill-refund";

describe("goodwillRefund", () => {
  test("reads the room price staff typed as cents; blank is nothing", () => {
    const read = (roomPrice: string, touristTax: boolean) => goodwillRefund({ roomPrice, touristTax });
    expect(read("12,50", false)).toEqual({ roomPriceCents: 1250, touristTax: false });
    expect(read("", true)).toEqual({ roomPriceCents: 0, touristTax: true });
  });

  test("null for nothing at all, and for a bad room price beside a ticked tourist tax", () => {
    for (const nothing of ["", "0"]) expect(goodwillRefund({ roomPrice: nothing, touristTax: false })).toBeNull();
    for (const bad of ["-1", "abc", "12.505", 12.5, null, undefined]) {
      expect(goodwillRefund({ roomPrice: bad, touristTax: true })).toBeNull();
    }
  });

  test("null for a tourist tax that isn't yes or no, and for anything that isn't the two", () => {
    for (const bad of ["5", 1, null, undefined]) expect(goodwillRefund({ roomPrice: "5", touristTax: bad })).toBeNull();
    for (const bad of ["20", 20, null, undefined, {}]) expect(goodwillRefund(bad)).toBeNull();
  });
});
