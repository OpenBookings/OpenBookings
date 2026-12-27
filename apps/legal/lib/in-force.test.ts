import { describe, expect, test } from "bun:test";
import { amsterdamToday, pickInForce } from "./in-force";

const v = (effectiveFrom: string, publishedAt = "2027-01-01T00:00:00Z") => ({ effectiveFrom, publishedAt });

describe("which version is in force", () => {
  test("the newest version whose date has passed", () => {
    const versions = [v("2027-03-01"), v("2027-01-01")];
    expect(pickInForce(versions, "2027-02-28")).toEqual({ current: v("2027-01-01"), upcoming: [v("2027-03-01")] });
    expect(pickInForce(versions, "2027-03-01")).toEqual({ current: v("2027-03-01"), upcoming: [] });
    expect(pickInForce([], "2027-01-01")).toEqual({ current: null, upcoming: [] });
  });

  test("of two versions with one date, the one published last", () => {
    const first = v("2027-01-01", "2026-12-01T00:00:00Z");
    const second = v("2027-01-01", "2026-12-02T00:00:00Z");
    expect(pickInForce([second, first], "2027-01-01").current).toEqual(second);
    expect(pickInForce([first, second], "2027-01-01").current).toEqual(second);
  });

  test("upcoming versions come soonest first", () => {
    expect(pickInForce([v("2027-05-01"), v("2027-04-01")], "2027-01-01").upcoming).toEqual([v("2027-04-01"), v("2027-05-01")]);
  });
});

test("the day starts at midnight in Amsterdam, in winter and in summer", () => {
  expect(amsterdamToday(new Date("2027-02-28T22:59:00Z"))).toBe("2027-02-28");
  expect(amsterdamToday(new Date("2027-02-28T23:30:00Z"))).toBe("2027-03-01");
  expect(amsterdamToday(new Date("2027-06-30T22:30:00Z"))).toBe("2027-07-01");
});
