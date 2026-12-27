import { beforeAll, describe, expect, test } from "bun:test";
import type { SerializedEditorState } from "@payloadcms/richtext-lexical/lexical";
import { copyHtml, headingId, renderText } from "./render";

process.env.PAYLOAD_SECRET ??= "test";
const { fromMarkdown, toMarkdown } = await import("./editor");

const MARKDOWN = `Read this first.

## 1. About these Terms

See [cancellations](#cancellations-changes-and-refunds) & <b>more</b>, and the [privacy policy](/privacy).

## 8. Cancellations, changes and refunds

### 8.1 Refunds

| Tier | Free until |
| --- | --- |
| **Flex** | 24 hours |

### 8.2 Refunds`;

describe("a text as a page", () => {
  let text: SerializedEditorState;
  beforeAll(async () => {
    text = await fromMarkdown(MARKDOWN);
  });

  test("a heading's address is its title without the number", () => {
    expect(headingId("8. Cancellations, changes and refunds")).toBe("cancellations-changes-and-refunds");
    expect(headingId("11.2 Messages and content")).toBe("messages-and-content");
    expect(headingId("Children's privacy")).toBe("childrens-privacy");
    expect(headingId("24 hours")).toBe("24-hours");
  });

  test("links inside the text land on a heading, and no two headings share an address", () => {
    const { html, headings } = renderText(text);
    expect(html).toContain('<h2 id="cancellations-changes-and-refunds">8. Cancellations, changes and refunds</h2>');
    expect(html).toContain('href="#cancellations-changes-and-refunds"');
    expect(html).toContain('<h3 id="refunds">');
    expect(html).toContain('<h3 id="refunds-2">');
    expect(headings).toEqual([
      { id: "about-these-terms", title: "1. About these Terms" },
      { id: "cancellations-changes-and-refunds", title: "8. Cancellations, changes and refunds" },
    ]);
  });

  test("what is typed as HTML is shown, not run", () => {
    expect(renderText(text).html).toContain("&lt;b&gt;more&lt;/b&gt;");
  });

  test("a table has a header row and no styling of its own", () => {
    const { html } = renderText(text);
    expect(html).toMatch(/<th scope="col">\s*Tier\s*<\/th>/);
    expect(html).toMatch(/<td>\s*<strong>Flex<\/strong>\s*<\/td>/);
    expect(html).not.toContain("style=");
  });

  test("the copy is one file with the title, version and date", () => {
    const html = copyHtml({ title: "Host Agreement", version: "2.0", effectiveFrom: "2027-03-01", url: "https://legal.example/host-agreement/v/2.0", text });
    expect(html).toStartWith("<!DOCTYPE html>");
    expect(html).toContain("<h1>Host Agreement</h1>");
    expect(html).toContain("Version 2.0, from 1 March 2027");
    expect(html).toContain("https://legal.example/host-agreement/v/2.0");
    expect(html).not.toMatch(/<script|<link|<img|@import|url\(/);
  });

  test("links in the copy work from an email, and leave the frame it is shown in", () => {
    const html = copyHtml({ title: "Terms", version: "2.0", effectiveFrom: "2027-03-01", url: "https://legal.example/terms/v/2.0", text });
    expect(html).toContain('<a target="_blank" rel="noopener" href="https://legal.example/privacy">');
    expect(html).toContain('<a href="#cancellations-changes-and-refunds">');
  });

  test("the Markdown has the same words", async () => {
    const markdown = await toMarkdown(text);
    expect(markdown).toContain("## 8. Cancellations, changes and refunds");
    expect(markdown).toMatch(/\|\s*\*\*Flex\*\*\s*\|\s*24 hours\s*\|/);
  });
});
