import { expect, test } from "bun:test";
import { convertMdx } from "./import";
import { LegalMarkdownError } from "./markdown";

test("the title, the translator's note and the dash list become plain Markdown", () => {
  const mdx = `{/*
  Draft: not reviewed.
*/}

export const title = "Privacybeleid";

<Lead>

Hallo.

</Lead>

<DashList items={[
  "Eén, met komma",
  "Twee",
]} />
`;
  const converted = { title: "Privacybeleid", markdown: "<Lead>\n\nHallo.\n\n</Lead>\n\n<DashList>\n\n- Eén, met komma\n- Twee\n\n</DashList>\n" };
  expect(convertMdx(mdx)).toEqual(converted);
  expect(convertMdx(mdx.replaceAll("\n", "\r\n"))).toEqual(converted);
});

test("a file without a title, or with anything else that runs, is refused", () => {
  expect(() => convertMdx("Text")).toThrow("title");
  expect(() => convertMdx('export const title = "T";\n\nIt is {1 + 1}.')).toThrow(LegalMarkdownError);
});
