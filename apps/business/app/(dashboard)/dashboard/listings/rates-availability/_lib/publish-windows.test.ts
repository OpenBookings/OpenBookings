import { describe, expect, test } from "bun:test";
import { changeDates, recordWindow, uncoveredDate, windowsForDates } from "./publish-windows";

const week1 = { from: "2031-03-03", to: "2031-03-09", version: "a" };
const week3 = { from: "2031-03-17", to: "2031-03-23", version: "c" };

describe("recordWindow", () => {
  test("with no draft, only the window on screen is kept, at its newest version", () => {
    expect(recordWindow([week1], week3, false)).toEqual([week3]);
    expect(recordWindow([week1], { ...week1, version: "a2" }, false)).toEqual([{ ...week1, version: "a2" }]);
  });

  test("while drafting, every window loaded is kept", () => {
    expect(recordWindow([week1], week3, true)).toEqual([week1, week3]);
  });

  test("while drafting, a window seen again keeps the version the edits were made against", () => {
    expect(recordWindow([week1, week3], { ...week1, version: "changed" }, true)).toEqual([week1, week3]);
  });
});

describe("a draft on week 1 and week 3", () => {
  const changes = [{ dates: ["2031-03-04"] }, { dates: ["2031-03-18", "2031-03-19"] }];
  const dates = changeDates(changes);

  test("sends both windows, so both are checked", () => {
    expect(windowsForDates([week1, week3], dates)).toEqual([week1, week3]);
    expect(uncoveredDate([week1, week3], dates)).toBeNull();
  });

  test("a window with nothing staged in it is left out", () => {
    const week2 = { from: "2031-03-10", to: "2031-03-16", version: "b" };
    expect(windowsForDates([week1, week2, week3], dates)).toEqual([week1, week3]);
  });

  test("the visible window alone does not cover week 1", () => {
    expect(uncoveredDate([week3], dates)).toBe("2031-03-04");
  });
});
