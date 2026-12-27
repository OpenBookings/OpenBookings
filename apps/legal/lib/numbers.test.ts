import { describe, expect, test } from "bun:test";
import { numberProblems } from "./numbers";

const MISSING = "Host session hours: 24 hours is not in the text";

describe("the key numbers of a document", () => {
  test("each has to be in the text", () => {
    expect(numberProblems("host-privacy", "Sessions end after 24 hours.", { hostSessionHours: 24 })).not.toContain(MISSING);
    expect(numberProblems("host-privacy", "Sessions end after 48 hours.", { hostSessionHours: 24 })).toContain(MISSING);
  });

  test("the same figure as a section number or in another unit doesn't count", () => {
    const text = "## 5. Security\n\nWe keep choices for 6 years. Within 24 days, 2 people answer.";
    const problems = numberProblems("host-privacy", text, { consentYears: 5, hostSessionHours: 24, hostRecordYears: 2 });
    expect(problems).toContain("Consent years: 5 years is not in the text");
    expect(problems).toContain(MISSING);
    expect(problems).toContain("Host record years: 2 years is not in the text");
  });

  test("every way the texts and lawyers write a number with its unit", () => {
    for (const text of ["thirty (30) days' notice", "a 30-day notice", "30 calendar days", "thirty (30) business days", "30\u00a0days"]) {
      expect(numberProblems("host-agreement", text, { terminationNoticeDays: 30 })).not.toContain(
        "Termination notice days: 30 days is not in the text",
      );
    }
  });

  test("each has to be filled in, for the documents that state it", () => {
    expect(numberProblems("host-privacy", "", {})).toContain("Host session hours is missing");
    expect(numberProblems("terms", "", {})).not.toContain("Host session hours is missing");
  });

  test("4.5 is not found inside another number", () => {
    const problem = "Commission percent: 4.5 percent is not in the text";
    for (const text of ["14.5%", "4.55%", "4.5.1", "24.5%"]) {
      expect(numberProblems("host-agreement", text, { commissionPercent: 4.5 })).toContain(problem);
    }
    for (const text of ["It is 4.5%.", "4.5 %", "(4.5 percent)", "4.5 per cent"]) {
      expect(numberProblems("host-agreement", text, { commissionPercent: 4.5 })).not.toContain(problem);
    }
  });
});
