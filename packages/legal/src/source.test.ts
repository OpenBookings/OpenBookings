import { expect, test } from "bun:test";
import { legalSource } from "./source";

const source = (value: string | undefined) => (["host-agreement", "host-privacy", "terms", "privacy"] as const).map((d) => legalSource(d, { LEGAL_SOURCE: value }));

test("the repo is the default", () => {
  for (const value of [undefined, "", " ", "repo"]) expect(source(value)).toEqual(["repo", "repo", "repo", "repo"]);
});

test("db is all documents, a list is only those", () => {
  expect(source("db")).toEqual(["db", "db", "db", "db"]);
  expect(source("host-agreement, terms")).toEqual(["db", "repo", "db", "repo"]);
});

test("a typo stops the page instead of quietly showing the repo", () => {
  for (const value of ["DB", "host-agrement", "terms,", "repo,terms"]) expect(() => source(value)).toThrow("LEGAL_SOURCE");
});
