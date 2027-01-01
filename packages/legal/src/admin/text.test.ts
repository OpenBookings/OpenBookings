import { expect, test } from "bun:test";
import { fillFacts, textProblems } from "./text";

const section = (id: string, text: string) => `<Section id="${id}" title="T">\n\n${text}\n\n</Section>`;

test("a placeholder becomes the number as the language writes it", () => {
  const text = "Commission is {{facts.commissionPercent}}%, and {{facts.commissionPercent}}% stays.";
  expect(fillFacts(text, { commissionPercent: 4.5 }, "en")).toBe("Commission is 4.5%, and 4.5% stays.");
  expect(fillFacts(text, { commissionPercent: 4.5 }, "nl")).toBe("Commission is 4,5%, and 4,5% stays.");
  expect(fillFacts(text, { commissionPercent: 4.5 }, "fr")).toBe("Commission is 4,5%, and 4,5% stays.");
});

test("a fact that isn't filled in yet stays visible, and blocks", () => {
  const filled = fillFacts(section("a", "Keep {{facts.commissionPercent}}%."), {}, "en");
  expect(filled).toContain("Keep [COMMISSION PERCENT]%.");
  expect(textProblems(filled)).toEqual(["[COMMISSION PERCENT] is not filled in"]);
});

test("a placeholder that isn't a number, or is none at all, is an error with its line", () => {
  for (const name of ["facts.typo", "facts.cancellationPolicy", "facts.toString", "commissionPercent", " process.exit() "]) {
    expect(() => fillFacts(`One\n\nTwo {{${name}}}`, {}, "en")).toThrow(`Line 3: {{${name}}} is not a fact`);
  }
});

test("what is wrong with a text, in one list", () => {
  expect(textProblems(section("a", "See [below](#b)."))).toEqual(['a link goes to "#b", which is not a section']);
  expect(textProblems(`${section("a", "See [below](#b).")}\n\n${section("b", "Here.")}`)).toEqual([]);
  expect(textProblems(section("a", "Registered under [KVK], hosted by [HOSTING] and [KVK]."))).toEqual(["[KVK] is not filled in", "[HOSTING] is not filled in"]);
  expect(textProblems(section("a", "See [KVK](https://kvk.nl)."))).toEqual([]);
  expect(textProblems("No section at all.")).toEqual(["the text has no sections"]);
  expect(textProblems("Line one\n\n<Oops>x</Oops>")).toEqual(["Line 3: <Oops> is not a tag of the legal texts"]);
  expect(textProblems(section("a", "{1 + 1}"))[0]).toMatch(/^Line 3: /);
});
