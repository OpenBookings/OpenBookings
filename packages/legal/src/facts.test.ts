import { expect, test } from "bun:test";
import { documentFacts, factProblems } from "./facts";
import { importedFacts } from "./import-facts";

test("a fact has to be in the text, in its own unit", () => {
  expect(factProblems("host-agreement", "You get thirty (30) days' notice.", { terminationNoticeDays: 30 })).toEqual([]);
  expect(factProblems("host-agreement", "You get 30 hours' notice.", { terminationNoticeDays: 30 })).toEqual(["Termination notice days: 30 days is not in the text"]);
  expect(factProblems("host-agreement", "- 30 minutes, if the problem is raised on the day", { hostFixWindowMinutes: 30 })).toEqual([]);
});

test("4.5 is not found inside another number", () => {
  for (const text of ["14.5%", "4.55%", "4.5.1", "24.5%"]) expect(factProblems("host-agreement", text, { commissionPercent: 4.5 })).toHaveLength(1);
  for (const text of ["It is 4.5%.", "4.5 %", "(4.5 percent)", "4.5 per cent"]) expect(factProblems("host-agreement", text, { commissionPercent: 4.5 })).toEqual([]);
});

test("an old text may lack a fact, but not carry one that belongs to another document", () => {
  expect(factProblems("terms", "", {})).toEqual([]);
  expect(factProblems("terms", "4.5%", { commissionPercent: 4.5 })).toEqual(["Commission percent does not belong in terms"]);
});

test("the cancellation rules have to be a row the code knows", () => {
  expect(factProblems("terms", "", { cancellationPolicy: "annex-b-2026-12-18-rev4" })).toEqual([]);
  expect(factProblems("terms", "", { cancellationPolicy: "annex-b-2099" as never })).toEqual(['Cancellation policy: no rules called "annex-b-2099"']);
});

test("each language writes a number and its unit its own way", () => {
  const facts = { guestProblemReportHours: 72, reviewWindowDays: 30 };
  expect(factProblems("terms", "binnen 72 uur, tot 30 dagen", facts, "nl")).toEqual([]);
  expect(factProblems("terms", "dans les 72 heures, pendant 30 jours", facts, "fr")).toEqual([]);
  expect(factProblems("terms", "within 72 hours, for 30 days", facts, "nl")).toHaveLength(2);
  expect(factProblems("host-agreement", "4,5%", { commissionPercent: 4.5 }, "nl")).toEqual([]);
  expect(factProblems("host-agreement", "4,5 %", { commissionPercent: 4.5 }, "fr")).toEqual([]);
  expect(factProblems("host-agreement", "4,5%", { commissionPercent: 4.5 })).toHaveLength(1);
  expect(factProblems("privacy", "12 maanden, 5 jaar", { moderationRecordMonths: 12, consentYears: 5 }, "nl")).toEqual([]);
  expect(factProblems("privacy", "12 mois, 5 ans", { moderationRecordMonths: 12, consentYears: 5 }, "fr")).toEqual([]);
});

test("a number has to be possible", () => {
  const wrong = (commissionPercent: never) => factProblems("host-agreement", `${commissionPercent}%`, { commissionPercent });
  for (const value of [0, -4, 101, 4.55, "4.5", null, Number.NaN]) expect(wrong(value as never)).toHaveLength(1);
  expect(factProblems("terms", "1.5 days", { reviewWindowDays: 1.5 })).toEqual(["Review window days: a whole number from 1 to 1095"]);
});

test("the facts a document needs are the ones it states", () => {
  expect(documentFacts("host-agreement")).toContain("commissionPercent");
  expect(documentFacts("terms")).not.toContain("commissionPercent");
  for (const [document, version] of [["host-agreement", "1.12"], ["host-privacy", "2026-12-31"], ["terms", "2026-12-18"], ["privacy", "2026-12-29"]] as const) {
    expect(documentFacts(document).filter((key) => !(key in importedFacts(document, version)))).toEqual([]);
  }
});
