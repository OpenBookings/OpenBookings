import { expect, test } from "bun:test";
import { importedFacts } from "./import-facts";

test("a version has what the versions before it stated, with its own changes", () => {
  expect(importedFacts("host-agreement", "1.9").cancellationPolicy).toBe("annex-b-2026-10-30-rev3");
  expect(importedFacts("host-agreement", "1.10").cancellationPolicy).toBe("annex-b-2026-12-18-rev4");
  expect(importedFacts("host-agreement", "1.10").commissionPercent).toBe(4.5);
  expect(importedFacts("privacy", "2026-09-21")).toEqual({});
});

test("the first host notice already keeps the security log for 2 years", () => {
  expect(importedFacts("host-privacy", "2026-12-12").hostRecordYears).toBe(2);
});
