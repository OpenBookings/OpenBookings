import { describe, expect, test } from "bun:test";
import { numberProblems, textOf } from "./numbers";

const MISSING = "Host session hours: 24 is not in the text";

describe("the key numbers of a document", () => {
  test("each has to be in the text", () => {
    expect(numberProblems("host-privacy", "Sessions end after 24 hours.", { hostSessionHours: 24 })).not.toContain(MISSING);
    expect(numberProblems("host-privacy", "Sessions end after 48 hours.", { hostSessionHours: 24 })).toContain(MISSING);
  });

  test("each has to be filled in, for the documents that state it", () => {
    expect(numberProblems("host-privacy", "", {})).toContain("Host session hours is missing");
    expect(numberProblems("terms", "", {})).not.toContain("Host session hours is missing");
  });

  test("4.5 is not found inside another number", () => {
    const problem = "Commission percent: 4.5 is not in the text";
    for (const text of ["14.5%", "4.55%", "4.5.1", "24.5%"]) {
      expect(numberProblems("host-agreement", text, { commissionPercent: 4.5 })).toContain(problem);
    }
    for (const text of ["It is 4.5%.", "We charge 4.5.", "(4.5 percent)"]) {
      expect(numberProblems("host-agreement", text, { commissionPercent: 4.5 })).not.toContain(problem);
    }
  });
});

test("the text of an editor document keeps words that are partly bold together, and blocks apart", () => {
  const text = (t: string) => ({ type: "text", text: t });
  const root = { type: "root", children: [{ type: "paragraph", children: [text("7"), text("2 hours")] }, { type: "paragraph", children: [text("5")] }] };
  expect(textOf({ root })).toBe("72 hours\n5");
  expect(textOf(null)).toBe("");
});
