import { describe, expect, test } from "bun:test";
import { cancelRefundCents, refundLeft } from "./refund-left";

const parts = (roomPriceCents: number, touristTaxCents: number) => ({ roomPriceCents, touristTaxCents });

describe("refundLeft", () => {
  test("each part less what went back of it", () => {
    expect(refundLeft(parts(40_000, 1_300), parts(0, 0))).toEqual(parts(40_000, 1_300));
    expect(refundLeft(parts(40_000, 1_300), parts(0, 650))).toEqual(parts(40_000, 650));
    expect(refundLeft(parts(40_000, 1_300), parts(40_000, 1_300))).toEqual(parts(0, 0));
  });

  test("an old refund of tax counted as room price: the two never offer more than is left in all", () => {
    expect(refundLeft(parts(40_000, 1_300), parts(40_500, 0))).toEqual(parts(0, 800));
  });
});

describe("cancelRefundCents", () => {
  const room = { paidCents: 20_650, touristTaxCents: 650 };

  test("what the rooms cost, while nothing was refunded", () => {
    expect(cancelRefundCents(parts(40_000, 1_300), [room, room])).toBe(41_300);
    expect(cancelRefundCents(parts(40_000, 1_300), [room])).toBe(20_650);
  });

  test("one of two rooms after all tourist tax went back: its room price only", () => {
    expect(cancelRefundCents(parts(40_000, 0), [room])).toBe(20_000);
  });

  test("never more than is left", () => {
    expect(cancelRefundCents(parts(0, 800), [room, room])).toBe(800);
  });
});
