import { describe, expect, test } from "bun:test";
import { touristServiceWords } from "./rate-inclusions";

describe("touristServiceWords", () => {
  test("finds tourist services in the host's words", () => {
    expect(touristServiceWords("Two massages and a guided tour of the vineyard")).toEqual(["massage", "guided", "tour"]);
    expect(touristServiceWords("Airport TRANSFER and ski  pass")).toEqual(["transfer", "ski pass"]);
  });

  test("meals, drinks and the hotel's own facilities pass", () => {
    expect(touristServiceWords("Christmas Eve dinner with champagne, spa access, late check-out")).toEqual([]);
    expect(touristServiceWords(null)).toEqual([]);
  });

  test("whole words only", () => {
    expect(touristServiceWords("Tournedos for dinner, a taxidermy-free room")).toEqual([]);
  });
});
