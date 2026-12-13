import { describe, expect, test } from "bun:test";
import { touristServiceWords } from "./rate-inclusions";

describe("touristServiceWords", () => {
  test("finds tourist services in the host's words", () => {
    expect(touristServiceWords("Two massages and a guided tour of the vineyard")).toEqual(["massage", "guided", "tour"]);
    expect(touristServiceWords("Airport TRANSFER and ski  pass")).toEqual(["transfer", "ski pass"]);
  });

  test("plurals, and every example Host Agreement 1.9 B.4.7 names", () => {
    expect(touristServiceWords("Two ski passes and lift passes")).toEqual(["ski pass", "lift pass"]);
    expect(
      touristServiceWords("transport of passengers, car rental, tickets to events, excursions, guided tours, spa treatments, ski passes, equipment rental"),
    ).toEqual(["transport", "rental", "ticket", "excursion", "guided", "tour", "treatment", "ski pass"]);
  });

  test("meals, drinks and the hotel's own facilities pass", () => {
    expect(touristServiceWords("Christmas Eve dinner with champagne, spa access, late check-out")).toEqual([]);
    expect(touristServiceWords(null)).toEqual([]);
  });

  test("whole words only", () => {
    expect(touristServiceWords("Tournedos for dinner, a taxidermy-free room")).toEqual([]);
  });
});
