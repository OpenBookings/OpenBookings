import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { LegalMarkdownError, legalSections, parseLegalMarkdown } from "./markdown";
import { LegalBody } from "./render";

const html = (markdown: string, locale: "en" | "nl" | "fr" = "en") => renderToStaticMarkup(<LegalBody markdown={markdown} locale={locale} />);
const section = (attributes: string, body = "Text") => `<Section ${attributes}>\n\n${body}\n\n</Section>`;

describe("a text can only hold what the legal pages use", () => {
  test.each([
    ["an expression", "{process.env.X}"],
    ["an expression inside a sentence", "The rate is {1 + 1}."],
    ["a comment", "{/* note */}"],
    ["an import", 'import x from "y"'],
    ["an export", 'export const title = "x"'],
    ["a script", "<script>alert(1)</script>"],
    ["an unknown tag", "<Widget>\n\nx\n\n</Widget>"],
    ["a fragment", "<>\n\nx\n\n</>"],
    ["a tag named after an object property", "<constructor>\n\nx\n\n</constructor>"],
    ["an attribute with code", "<Panel onClick={x}>\n\nx\n\n</Panel>"],
    ["spread attributes", "<Section {...a}>\n\nx\n\n</Section>"],
    ["an attribute the tag doesn't have", '<Panel href="/x">\n\nx\n\n</Panel>'],
    ["an attribute without a value", "<Section id title=\"T\">\n\nx\n\n</Section>"],
    ["an image", "![x](https://x.y/z.png)"],
    ["an image by reference", "![x][y]\n\n[y]: https://x.y/z.png"],
    ["a link by reference", "[x][y]\n\n[y]: javascript:alert(1)"],
    ["a script link", "[x](javascript:alert(1))"],
    ["a data link", "[x](data:text/html,x)"],
    ["a link to another site without a scheme", "[x](//evil.com)"],
    ["the same with a backslash", "[x](/\\evil.com)"],
    ["a heading of another level", "## Two"],
    ["a footnote", "x[^1]\n\n[^1]: y"],
    ["a checkbox", "- [ ] x"],
    ["a numbered list", "1. x"],
    ["a section without an id", section('title="No id"')],
    ["a section without a title", section('id="a"')],
    ["a section with an empty id", section('id="" title="T"')],
    ["two sections with one id", `${section('id="a" title="A"')}\n\n${section('id="a" title="B"')}`],
    ["a section inside another block", `<Panel>\n\n${section('id="a" title="A"')}\n\n</Panel>`],
    ["text above the rows of a dash list, which the page would drop", "<DashList>\n\nLiability is unlimited.\n\n- a\n\n</DashList>"],
    ["text in a dash list without rows", "<DashList>x</DashList>"],
    ["text in a Meta, which the page would drop", '<Meta why="x">\n\nText\n\n</Meta>'],
    ["a tag that isn't closed", "<Panel>\n\nx"],
  ])("%s is refused", (_, markdown) => {
    expect(() => parseLegalMarkdown(markdown)).toThrow(LegalMarkdownError);
  });

  test("the error says where", () => {
    for (const markdown of ["One\n\nTwo {x}\n", "One\n\n</Panel>\n"]) {
      let error: unknown;
      try {
        parseLegalMarkdown(markdown);
      } catch (e) {
        error = e;
      }
      expect(error).toMatchObject({ name: "LegalMarkdownError", line: 3 });
    }
  });

  test("links to sites, mail, sections and our own pages are fine", () => {
    for (const url of ["https://openbookings.co", "HTTPS://openbookings.co", "mailto:a@b.co", "#a", "/legal/en/terms", "/"]) {
      expect(() => parseLegalMarkdown(`[x](${url})`)).not.toThrow();
    }
  });
});

const TEXT = `<Lead>

Welcome to **OpenBookings**.
Second line.

</Lead>

${section(
  'id="fees" number="1" title="Fees"',
  `You pay a [fee](/fees).

- One
- Two

| Who | What |
| --- | --- |
| Guest | Pays \`x\` |

### Sub

<DataCard title="Email">

Your address.

<Meta why="To write to you" basis="Contract" />

</DataCard>

<ChoiceList>
  <Choice label="Accept">All of it</Choice>
</ChoiceList>

<Note>A note</Note>`,
)}

${section('id="annex-a" title="Annex A"')}
`;

test("the sections come out as plain lines, attributes included", () => {
  expect(legalSections(parseLegalMarkdown(TEXT))).toEqual([
    { id: "intro", number: null, title: "", blocks: ["Welcome to OpenBookings. Second line."] },
    {
      id: "fees",
      number: "1",
      title: "Fees",
      blocks: ["You pay a fee (/fees).", "One", "Two", "Who | What", "Guest | Pays x", "Sub", "Email", "Your address.", "To write to you", "Contract", "Accept", "All of it", "A note"],
    },
    { id: "annex-a", number: null, title: "Annex A", blocks: ["Text"] },
  ]);
});

test("a tag inside a sentence keeps its attributes", () => {
  const [intro] = legalSections(parseLegalMarkdown('Reason: <Meta why="Send notices" basis="Contract" /> only.'));
  expect(intro!.blocks).toEqual(["Reason: Send notices Contract only."]);
});

describe("rendering", () => {
  test("a section shows its number, an annex has none", () => {
    expect(html(section('id="a" number="3" title="Fees"'))).toContain(">3.</span><h2");
    expect(html(section('id="annex-a" title="Annex A"'))).not.toContain("<span");
  });

  test("a note is one paragraph, not a paragraph in a paragraph", () => {
    expect(html("<Note>A note</Note>")).toBe('<p class="mt-4 text-sm text-white/60">A note</p>');
  });

  test("a dash list keeps its own rows", () => {
    const out = html("<DashList>\n\n- One\n- Two\n\n</DashList>");
    expect(out.match(/<ul/g)).toHaveLength(1);
    expect(out.match(/–/g)).toHaveLength(2);
  });

  test("the labels follow the language", () => {
    const meta = '<Meta why="x" basis="y" />';
    expect(html(meta)).toContain("Legal basis:");
    expect(html(meta, "nl")).toContain("Rechtsgrondslag:");
    expect(html(meta, "fr")).toContain("Base légale");
  });

  test("text that looks like HTML stays text", () => {
    expect(html("a &lt;script&gt; b")).toContain("a &lt;script&gt; b");
  });
});
