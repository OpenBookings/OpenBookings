import { describe, expect, test } from "bun:test";
import { bedFact, roomTitle } from "./room-facts";

describe("roomTitle", () => {
  test("adds the type when the name doesn't say it", () => {
    expect(roomTitle("Canal View", "Double")).toBe("Canal View Double");
  });
  test("leaves a name that already says it, whatever the case", () => {
    expect(roomTitle("Canal View Double", "double")).toBe("Canal View Double");
  });
  test("no type", () => {
    expect(roomTitle("Attic", null)).toBe("Attic");
  });
});

describe("bedFact", () => {
  test("adds bed", () => {
    expect(bedFact("King")).toBe("King bed");
  });
  test("doesn't say bed twice", () => {
    expect(bedFact("King bed")).toBe("King bed");
    expect(bedFact("Sofa bed")).toBe("Sofa bed");
  });
  test("no bed type", () => {
    expect(bedFact(null)).toBeNull();
  });
});
