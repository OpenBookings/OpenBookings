import { expect, test } from "bun:test";
import type { Draft } from "./drafts";
import { draftProblems, fillFacts, plainProblems, textProblems } from "./text";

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

test("anything left between brackets, except what our texts mean by it", () => {
  for (const open of ["[kvk]", "[KVK-nummer]", "[to be confirmed]"]) expect(textProblems(section("a", `By ${open}.`))).toEqual([`${open} is not filled in`]);
  expect(textProblems(section("a", "By [**KVK**]."))).toEqual(["[KVK] is not filled in"]);
  expect(textProblems(section("a", "We show [removed] instead. [ Reserved — to be issued later ]"))).toEqual([]);
});

test("a draft's title, short summary and summary can't hold a placeholder, and the PDF has to have every character", () => {
  const draft: Draft = {
    id: "x", document: "terms", version: "2", revision: 1, facts: {}, summary: "To {{facts.reviewWindowDays}} days. [KVK]",
    texts: [
      { locale: "en", title: "Terms [TITLE]", markdown: section("a", "From Łódź → here, −3 and €5 – “fine”."), inShort: ["[X] {{y}}"], isAuthoritative: true, translationStatus: "translated" },
      { locale: "nl", title: "Łódź", markdown: section("a", "Łódź"), inShort: [], isAuthoritative: false, translationStatus: "translated" },
    ],
  };
  expect(draftProblems(draft, null).filter((p) => !/^Terms: .* is not filled in$/.test(p))).toEqual([
    "Terms, summary: {{facts.reviewWindowDays}} is not filled in",
    "Terms, summary: [KVK] is not filled in",
    "Terms, English: [TITLE] is not filled in",
    "Terms, English: [X] is not filled in",
    "Terms, English: {{y}} is not filled in",
    "Terms, English: the PDF in the email can't show Ł, ź, →, −",
  ]);
});

test("unclosed brackets, however many, don't keep the editor waiting", () => {
  const start = performance.now();
  fillFacts("{{a".repeat(50_000), {}, "en");
  plainProblems("{{a".repeat(50_000) + "[".repeat(50_000));
  expect(performance.now() - start).toBeLessThan(500);
});

test("the lines beside Accept say the same numbers as the facts", () => {
  const draft = (line: string): Draft => ({
    id: "x", document: "host-agreement", version: "2", revision: 1, facts: { commissionPercent: 6 }, summary: "Commission.",
    texts: [{ locale: "en", title: "Host Agreement", markdown: section("a", "We charge 6%, and 4.5% before."), inShort: [line, "Never on tourist tax"], isAuthoritative: true, translationStatus: "translated" }],
  });
  const about = (line: string) => draftProblems(draft(line), null).filter((p) => p.includes("In short"));
  expect(about("4.5% of the room price incl. VAT")).toEqual(['Host Agreement, English: In short says 4.5 percent, which is none of the facts']);
  expect(about("6% of the room price incl. VAT")).toEqual([]);
});
