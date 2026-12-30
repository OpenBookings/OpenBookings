import { describe, expect, test } from "bun:test";
import { cancelRefundCents } from "./refund-left";

const parts = (roomPriceCents: number, touristTaxCents: number) => ({ roomPriceCents, touristTaxCents });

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
