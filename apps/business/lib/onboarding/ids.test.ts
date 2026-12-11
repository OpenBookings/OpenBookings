import { describe, expect, test } from "bun:test";
import { isValidKvk, isValidRsin } from "./ids";

describe("isValidRsin", () => {
  test("accepts 9 digits that pass the elfproef", () => {
    // 9*1 + 8*1 + 7*1 + 6*2 + 5*2 + 4*2 + 3*3 + 2*3 - 1*3 = 66 = 6 * 11
    expect(isValidRsin("111222333")).toBe(true);
    // 9*1 + 8*2 + 7*3 + 6*4 + 5*5 + 4*6 + 3*7 + 2*8 - 1*2 = 154 = 14 * 11
    expect(isValidRsin("123456782")).toBe(true);
  });

  test("ignores spaces and dots a host types between the groups", () => {
    expect(isValidRsin("1234.56.782")).toBe(true);
    expect(isValidRsin(" 123 456 782 ")).toBe(true);
  });

  test("refuses a number that fails the elfproef", () => {
    expect(isValidRsin("123456789")).toBe(false);
    expect(isValidRsin("859371246")).toBe(false);
  });

  test("refuses the wrong length, letters and all zeros", () => {
    for (const value of ["12345678", "1234567820", "12345678a", "", "000000000"]) {
      expect(isValidRsin(value)).toBe(false);
    }
  });
});

describe("isValidKvk", () => {
  test("accepts exactly 8 digits", () => {
    expect(isValidKvk("71920384")).toBe(true);
    expect(isValidKvk(" 7192 0384 ")).toBe(true);
  });

  test("refuses anything else", () => {
    for (const value of ["7192038", "719203845", "7192038a", "", "00000000"]) {
      expect(isValidKvk(value)).toBe(false);
    }
  });
});
