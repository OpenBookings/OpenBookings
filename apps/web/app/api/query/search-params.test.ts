import { describe, expect, test } from "bun:test";
import { parseSearchParams, SEARCH_RADIUS_M } from "./search-params";

const TODAY = "2026-12-15";
const parse = (q: string) => parseSearchParams(new URLSearchParams(q), TODAY);

describe("parseSearchParams", () => {
  test("no dates is an undated search, guest params ignored", () => {
    const { input, errors } = parse("lat=52.37&lon=4.9&place=Amsterdam&adults=99");
    expect(errors).toEqual([]);
    expect(input).toEqual({ dated: false, lat: 52.37, lon: 4.9, place: "Amsterdam" });
  });
  test("only check-in asks for check-out", () => {
    const { input, errors } = parse("lat=52.37&lon=4.9&checkin=2027-01-15");
    expect(input).toBeNull();
    expect(errors).toContain("checkout is required");
  });
  test("only check-out asks for check-in", () => {
    const { input, errors } = parse("lat=52.37&lon=4.9&checkout=2027-01-17");
    expect(input).toBeNull();
    expect(errors).toContain("checkin is required");
  });
  test("both dates is a dated search", () => {
    const { input } = parse("lat=52.37&lon=4.9&checkin=2027-01-15&checkout=2027-01-17&adults=2&rooms=1");
    expect(input).toMatchObject({ dated: true, checkIn: "2027-01-15", checkOut: "2027-01-17", adults: 2, lat: 52.37, lon: 4.9 });
  });
  test("a check-in in the past is refused", () => {
    const { input, errors } = parse("lat=52.37&lon=4.9&checkin=2026-12-01&checkout=2026-12-03");
    expect(input).toBeNull();
    expect(errors.length).toBeGreaterThan(0);
  });
  test("coordinates are still required", () => {
    expect(parse("").errors).toEqual(["lat is required", "lon is required"]);
  });
  test("radius", () => expect(SEARCH_RADIUS_M).toBe(250_000));
});
