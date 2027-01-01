import { expect, test } from "bun:test";
import { factProblems } from "./facts";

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
