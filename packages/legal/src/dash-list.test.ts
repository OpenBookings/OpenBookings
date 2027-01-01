import { expect, test } from "bun:test";
import { plainDashLists } from "./dash-list";

test("each list becomes Markdown, and the text around it stays", () => {
  expect(plainDashLists('A\n<DashList items={["one", "two [2]",]} />\nB <Other x={[1]} />\n<DashList items={[\n  "three",\n]}\n/>')).toBe(
    "A\n<DashList>\n\n- one\n- two [2]\n\n</DashList>\nB <Other x={[1]} />\n<DashList>\n\n- three\n\n</DashList>",
  );
  expect(plainDashLists("<DashList items={[")).toBe("<DashList items={[");
});

test("unclosed lists, however many, take no time", () => {
  const start = performance.now();
  plainDashLists("<DashList items={[a".repeat(20_000));
  expect(performance.now() - start).toBeLessThan(500);
});
