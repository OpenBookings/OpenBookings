import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { convertMdx } from "./import";
import { legalSections, parseLegalMarkdown } from "./markdown";
import { legalPdf } from "./pdf";

/** The words in an uncompressed PDF: pdfkit writes them as hex, in pieces between kerning. */
function words(pdf: Uint8Array): string {
  const raw = Buffer.from(pdf).toString("latin1");
  return [...raw.matchAll(/\[((?:<[0-9a-f]*>|[-\d. ])*)\] TJ/g)]
    .map(([, pieces]) => [...pieces!.matchAll(/<([0-9a-f]*)>/g)].map(([, hex]) => new TextDecoder("windows-1252").decode(Buffer.from(hex!, "hex"))).join(""))
    .join(" ")
    .replace(/\s+/g, " ");
}
const input = { title: "Terms", version: "2027-03-01", effectiveAt: new Date("2027-02-28T23:00:00Z") };
const letters = (text: string) => text.replace(/[^\p{L}\p{N}€%]/gu, "");

test("every word of every text we have is in it, in order", async () => {
  for (const file of ["business/content/legal/host-agreement/1.12", "business/content/legal/host-privacy/2026-12-31", "web/content/legal/terms/2026-12-18", "web/content/legal/privacy/2026-12-29"]) {
    const { markdown } = convertMdx(readFileSync(new URL(`../../../apps/${file}/en.mdx`, import.meta.url), "utf8"));
    const text = letters(words(await legalPdf({ ...input, markdown }, { compress: false })));
    for (const { title, blocks } of legalSections(parseLegalMarkdown(markdown))) {
      for (const block of [title, ...blocks].flatMap((b) => b.split(" | "))) {
        // Outside a table the link itself has the address, not the words.
        const words = block.replace(/ \((?:https?:|mailto:|\/|#)[^\s)]*\)/g, "");
        if (![block, words].some((w) => text.includes(letters(w)))) throw new Error(`${file}: not in the PDF: ${block.slice(0, 200)}`);
      }
    }
  }
}, 30_000);

test("says which version it is and when it takes effect", async () => {
  const text = words(await legalPdf({ ...input, markdown: "Hello" }, { compress: false }));
  expect(text).toContain("Version 2027-03-01");
  expect(text).toContain("1 March 2027, 00:00 (Amsterdam)");
});

test("is the same file every time: an email sent again under its key has to be the same email", async () => {
  const markdown = `<Section id="a" title="A">\n\nText **bold** [link](https://example.com)\n\n| a | b |\n| --- | --- |\n| c | d |\n\n</Section>`;
  const [first, second] = [await legalPdf({ ...input, markdown }), await legalPdf({ ...input, markdown })];
  expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
  expect(Buffer.from(first).subarray(0, 5).toString()).toBe("%PDF-");
});

test("a link in a table or alone in a note keeps its address", async () => {
  const pdf = await legalPdf({ ...input, markdown: "| a |\n| --- |\n| [Form](https://example.com/form) |\n\n<Note>[Read](https://example.com/read)</Note>" }, { compress: false });
  expect(words(pdf)).toContain("Form (https://example.com/form)");
  expect(Buffer.from(pdf).toString("latin1")).toContain("https://example.com/read");
});
