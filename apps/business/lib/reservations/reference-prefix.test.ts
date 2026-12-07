import { describe, expect, test } from "bun:test";
import { parseReferencePrefix } from "./reference-prefix";

describe("reading the start of a booking reference typed into ⌘K", () => {
  test("takes 4 to 8 characters however they are written", () => {
    const cases: Array<[string, string]> = [
      ["OB-58AF", "58af"],
      ["ob 58af", "58af"],
      ["#58af", "58af"],
      ["58AF", "58af"],
      ["ob-58af-27", "58af27"],
      ["OB-58AF-27D1", "58af27d1"],
    ];
    for (const [raw, prefix] of cases) expect(parseReferencePrefix(raw)).toBe(prefix);
  });

  test("reads a misread O, I or L as the digit it must be", () => {
    expect(parseReferencePrefix("OB-5O1L")).toBe("5011");
  });

  test("a full booking ID comes back whole", () => {
    const id = "58af27d1-0000-4000-8000-000000000001";
    expect(parseReferencePrefix(id.toUpperCase())).toBe(id);
  });

  test("a name, or too little to go on, is not a reference", () => {
    for (const raw of ["jansen", "emma", "58a", "OB-", "", "ob 58af27d1x"]) {
      expect(parseReferencePrefix(raw)).toBeNull();
    }
  });
});
