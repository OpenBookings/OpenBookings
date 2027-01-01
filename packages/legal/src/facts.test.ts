import { describe, expect, test } from "bun:test";
import { documentFacts, factChangeProblems, factProblems } from "./facts";
import { importedFacts } from "./import-facts";
import type { LegalFacts } from "./types";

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

describe("a number changes in the fact and the text together", () => {
  const before = { facts: { reviewWindowDays: 30, reviewOpensHours: 24 }, text: "30 days to review. We answer in 30 days. Opens after 24 hours." };
  const check = (text: string, facts: LegalFacts, raw = text) => factChangeProblems({ text, raw, facts }, before, "en");

  test("the same facts and the same text, or both changed", () => {
    expect(check(before.text, before.facts)).toEqual([]);
    expect(check(before.text.replace("30 days to", "45 days to"), { ...before.facts, reviewWindowDays: 45 })).toEqual([]);
  });

  test("the fact changed, the text didn't: another number of the kind is no proof", () => {
    expect(check(`${before.text} Or 14 days.`.replace(" Or 14 days.", ""), { ...before.facts, reviewWindowDays: 24 })).toHaveLength(1);
    const old = { facts: before.facts, text: `${before.text} Pay in 14 days.` };
    expect(factChangeProblems({ text: old.text, raw: old.text, facts: { ...before.facts, reviewWindowDays: 14 } }, old, "en")).toEqual([
      "Review window days went from 30 to 14, but the text didn't change with it. Write {{facts.reviewWindowDays}} where it belongs.",
    ]);
  });

  test("the text changed, the fact didn't", () => {
    expect(check(before.text.replace("30 days to", "45 days to"), before.facts)).toEqual([
      "The text says 30 days less often, and Review window days is still 30. Change it too, or write {{facts.reviewWindowDays}} where it belongs.",
    ]);
  });

  test("a placeholder ties the text to the fact, so it settles it", () => {
    const text = before.text.replace("answer in 30", "answer in 45");
    expect(check(text, before.facts, text.replace("30 days to", "{{facts.reviewWindowDays}} days to"))).toEqual([]);
  });

  test("leaving a sentence out is no change of a number", () => {
    expect(check(before.text.replace(" We answer in 30 days.", ""), before.facts)).toEqual([]);
  });

  test("two facts with one value: only one of them changes", () => {
    const old = { facts: { commissionNoticeDays: 30, terminationNoticeDays: 30 }, text: "Commission: 30 days. Ending: 30 days." };
    const text = "Commission: 60 days. Ending: 30 days.";
    expect(factChangeProblems({ text, raw: text, facts: { commissionNoticeDays: 60, terminationNoticeDays: 30 } }, old, "en")).toEqual([]);
    expect(factChangeProblems({ text, raw: text, facts: { commissionNoticeDays: 60, terminationNoticeDays: 60 } }, old, "en")).toHaveLength(2);
  });

  test("in Dutch and French too", () => {
    expect(factChangeProblems({ text: "30 dagen", raw: "30 dagen", facts: { reviewWindowDays: 14 } }, { facts: { reviewWindowDays: 30 }, text: "30 dagen" }, "nl")).toHaveLength(1);
    expect(factChangeProblems({ text: "14 jours", raw: "14 jours", facts: { reviewWindowDays: 14 } }, { facts: { reviewWindowDays: 30 }, text: "30 jours" }, "fr")).toEqual([]);
  });
});

test("the free cancellation times are those of the cancellation rules", () => {
  const facts = { cancellationPolicy: "annex-b-2026-12-18-rev4", freeCancellationFlexHours: 72, freeCancellationStandardDays: 7 } as const;
  expect(factProblems("host-agreement", "72 hours, 7 days", facts)).toEqual(["Free cancellation Flex hours: annex-b-2026-12-18-rev4 says 24"]);
});
