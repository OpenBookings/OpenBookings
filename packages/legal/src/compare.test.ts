import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { compareTexts, parseRange } from "./compare";
import { convertMdx } from "./import";

const section = (id: string, body: string, { number, title = id }: { number?: string; title?: string } = {}) =>
  `<Section id="${id}"${number ? ` number="${number}"` : ""} title="${title}">\n\n${body}\n\n</Section>\n\n`;

test("one changed word is one removed and one added piece", () => {
  const [change] = compareTexts(section("fees", "You pay 4.5% now."), section("fees", "You pay 5% now."));
  expect(change).toMatchObject({ id: "fees", change: "changed" });
  expect(change!.pieces).toEqual([
    { kind: "same", text: "You pay " },
    { kind: "removed", text: "4.5" },
    { kind: "added", text: "5" },
    { kind: "same", text: "% now." },
  ]);
});

test("added, removed and renumbered sections are named as such, each in its place", () => {
  const from = section("a", "A", { number: "1" }) + section("b", "B", { number: "2" }) + section("c", "C", { number: "3" });
  const to = section("new", "New", { number: "1" }) + section("a", "A", { number: "2" }) + section("c", "C", { number: "3" });
  expect(compareTexts(from, to).map(({ id, change, renumberedFrom }) => [id, change, renumberedFrom])).toEqual([
    ["new", "added", null],
    ["a", "same", "1"],
    ["b", "removed", null],
    ["c", "same", null],
  ]);
});

test("a section that gets a number, or loses it, is renumbered", () => {
  const [plain, numbered] = [section("a", "A"), section("a", "A", { number: "1" })];
  expect(compareTexts(plain, numbered)[0]).toMatchObject({ change: "same", number: "1", renumberedFrom: "–" });
  expect(compareTexts(numbered, plain)[0]).toMatchObject({ change: "same", number: null, renumberedFrom: "1" });
});

test("only the address of a link changed: it shows", () => {
  const [change] = compareTexts(section("a", "See [the fee](/fees) now."), section("a", "See [the fee](/new-fees) now."));
  expect(change!.change).toBe("changed");
  expect(change!.pieces.map((p) => p.text).join("")).toContain("new-fees");
  // An address that is the text itself is not said twice.
  const [mail] = compareTexts(section("a", "Write to [x@y.nl](mailto:x@y.nl)."), section("a", "Write to [x@y.nl](mailto:x@y.nl)."));
  expect(mail!.pieces).toEqual([{ kind: "same", text: "Write to x@y.nl." }]);
});

test("only the title changed: the section is changed, with the old title", () => {
  expect(compareTexts(section("a", "A", { title: "Old" }), section("a", "A", { title: "New" }))).toEqual([
    { id: "a", number: null, title: "New", titleFrom: "Old", change: "changed", renumberedFrom: null, pieces: [{ kind: "same", text: "A" }] },
  ]);
});

test("the same text twice has only unchanged sections", () => {
  const text = `<Lead>\n\nHello\n\n</Lead>\n\n${section("a", "A")}`;
  expect(compareTexts(text, text).map((c) => c.change)).toEqual(["same", "same"]);
});

test("a new list item is added on a line of its own", () => {
  const [change] = compareTexts(section("a", "- One\n- Two"), section("a", "- One\n- New\n- Two"));
  expect(change!.pieces.filter((p) => p.kind !== "same").map((p) => p.text.trim())).toEqual(["New"]);
});

test("a range is two version names with three dots between them", () => {
  expect(parseRange("1.11...1.12")).toEqual(["1.11", "1.12"]);
  expect(parseRange("2026-12-27...2026-12-29")).toEqual(["2026-12-27", "2026-12-29"]);
  for (const range of ["1.11..1.12", "...1.12", "1.11...", "1.11...1.12...1.13", "1.11....1.12", "1.11", "", "a b...c"]) expect(parseRange(range)).toBeNull();
});

test("the longest way round, 1.3 against 1.12, takes under a second", () => {
  const text = (version: string) =>
    convertMdx(readFileSync(`${import.meta.dir}/../../../apps/business/content/legal/host-agreement/${version}/en.mdx`, "utf8")).markdown;
  const [from, to] = [text("1.3"), text("1.12")];
  const start = performance.now();
  expect(compareTexts(from, to).some((c) => c.change === "changed")).toBe(true);
  expect(performance.now() - start).toBeLessThan(1000);
});
