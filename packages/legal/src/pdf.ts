/// <reference path="./pdfkit-fonts.d.ts" />
import type { Nodes, PhrasingContent, TableRow } from "mdast";
import * as pdfkit from "pdfkit";
import Helvetica from "pdfkit/standard-fonts/Helvetica";
import HelveticaBold from "pdfkit/standard-fonts/HelveticaBold";
import HelveticaOblique from "pdfkit/standard-fonts/HelveticaOblique";
import { parseLegalMarkdown } from "./markdown";
import { META_LABELS } from "./ui/elements";
import { effectiveMoment, LEGAL_STRINGS } from "./ui/strings";

// Once bundled, pdfkit can't find its own fonts.
const { default: PDFDocument, registerStdFonts } = pdfkit as unknown as { default: typeof import("pdfkit"); registerStdFonts: (...fonts: unknown[]) => void };
registerStdFonts(Helvetica, HelveticaBold, HelveticaOblique);

// The standard fonts cover the characters of Western Europe; pdf.test.ts checks our texts.
const FONTS = { regular: "Helvetica", bold: "Helvetica-Bold", italic: "Helvetica-Oblique" } as const;
const INDENT = 14;

const plain = (node: Nodes): string => ("value" in node ? node.value : "children" in node ? node.children.map(plain).join("") : "");
/** A table cell has no clickable links here. */
const cellText = (node: Nodes): string => {
  if (node.type === "link" && /^https?:/.test(node.url) && plain(node) !== node.url) return `${plain(node)} (${node.url})`;
  return "children" in node ? node.children.map(cellText).join("") : plain(node);
};
const attribute = (node: Nodes, name: string) => {
  const found = "attributes" in node ? node.attributes.find((a) => "name" in a && a.name === name) : undefined;
  return found ? String(found.value) : "";
};

type Run = { text: string; font: keyof typeof FONTS; link?: string };
const runs = (nodes: PhrasingContent[], font: Run["font"] = "regular", link?: string): Run[] =>
  nodes.flatMap((node) => {
    if (node.type === "strong") return runs(node.children, "bold", link);
    if (node.type === "emphasis") return runs(node.children, "italic", link);
    // Our own pages and sections have no address in a file.
    if (node.type === "link") return runs(node.children, font, /^(https?|mailto):/.test(node.url) ? node.url : link);
    return [{ text: plain(node).replace(/\s+/g, " "), font, link }];
  });

/**
 * A text in English as a file to keep: the attachment of an email. Only the
 * input decides what is in it, so the same email can be sent again under the
 * same key.
 */
export function legalPdf(
  { title, version, effectiveAt, markdown }: { title: string; version: string; effectiveAt: Date; markdown: string },
  { compress = true }: { compress?: boolean } = {},
): Promise<Uint8Array> {
  const pdf = new PDFDocument({
    size: "A4",
    margin: 56,
    compress,
    info: { Title: `${title} ${version}`, Author: "OpenBookings B.V.", CreationDate: effectiveAt, ModDate: effectiveAt },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Uint8Array>((resolve, reject) => {
    pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
    pdf.on("end", () => resolve(Buffer.concat(chunks)));
    pdf.on("error", reject);
  });
  const t = LEGAL_STRINGS.en;
  const left = pdf.page.margins.left;

  const heading = (text: string, size: number) => {
    // Never the last line of a page.
    if (pdf.y > pdf.page.height - 120) pdf.addPage();
    pdf.moveDown(0.8).font(FONTS.bold).fontSize(size).text(text, left).moveDown(0.4);
  };
  const paragraph = (parts: Run[], indent: number, bullet = false) => {
    pdf.fontSize(10);
    if (bullet) {
      if (pdf.y > pdf.page.height - 80) pdf.addPage();
      const { y } = pdf;
      pdf.font(FONTS.regular).text("•", left + indent - INDENT, y, { lineBreak: false });
      pdf.y = y;
    }
    parts.forEach((part, i) => {
      const options = { continued: i < parts.length - 1, link: part.link ?? null, underline: part.link !== undefined, lineGap: 2 };
      pdf.font(FONTS[part.font]);
      if (i === 0) pdf.text(part.text, left + indent, pdf.y, options);
      else pdf.text(part.text, options);
    });
    pdf.moveDown(0.5);
  };
  const say = (text: string, font: Run["font"], indent: number) => paragraph([{ text, font }], indent);

  // Not pdf.table(): it cuts off the end of a text that only just fits its cell.
  function tableRow(row: TableRow, head: boolean): void {
    const cells = row.children.map((cell) => cellText(cell).replace(/\s+/g, " "));
    const width = pdf.page.width - 2 * left;
    // A term and what it means: the second needs the room.
    const share = cells.length === 2 ? [0.3, 0.7] : cells.map(() => 1 / cells.length);
    pdf.font(head ? FONTS.bold : FONTS.regular).fontSize(9);
    const height = Math.max(...cells.map((cell, i) => pdf.heightOfString(cell, { width: width * share[i]! - 8 }))) + 10;
    if (pdf.y + height > pdf.page.height - left) pdf.addPage();
    const top = pdf.y;
    let x = left;
    cells.forEach((cell, i) => {
      pdf.text(cell, x, top + 5, { width: width * share[i]! - 8 });
      x += width * share[i]!;
    });
    pdf.moveTo(left, top + height).lineTo(left + width, top + height).lineWidth(0.5).strokeColor("#bbbbbb").stroke();
    pdf.x = left;
    pdf.y = top + height;
  }

  function write(node: Nodes, indent: number): void {
    if (node.type === "paragraph") return paragraph(runs(node.children), indent);
    if (node.type === "heading") return heading(plain(node), 11);
    if (node.type === "table") {
      node.children.forEach((row, i) => tableRow(row, i === 0));
      pdf.moveDown(0.8);
      return;
    }
    if (node.type === "listItem") {
      node.children.forEach((child, i) => (i === 0 && child.type === "paragraph" ? paragraph(runs(child.children), indent + INDENT, true) : write(child, indent + INDENT)));
      return;
    }
    if (node.type === "mdxJsxFlowElement" || node.type === "mdxJsxTextElement") {
      const number = attribute(node, "number");
      if (node.name === "Section") heading(number ? `${number}. ${attribute(node, "title")}` : attribute(node, "title"), 14);
      else if (node.name === "Meta") {
        if (attribute(node, "why")) say(`${META_LABELS.en.why} ${attribute(node, "why")}`, "italic", indent);
        if (attribute(node, "basis")) say(`${META_LABELS.en.legalBasis} ${attribute(node, "basis")}`, "italic", indent);
      } else if (attribute(node, "title") || attribute(node, "label")) say(attribute(node, "title") || attribute(node, "label"), "bold", indent);
    }
    if ("children" in node && !node.children.some((c) => c.type === "text" || c.type === "link")) for (const child of node.children) write(child, indent);
    // <Note>text</Note>: a tag around words, without a paragraph.
    else if ("children" in node) paragraph(runs(node.children as PhrasingContent[]), indent);
  }

  pdf.font(FONTS.bold).fontSize(20).text(title).moveDown(0.3);
  pdf.font(FONTS.regular).fontSize(9).fillColor("#555555").text(`${t.version} ${version} · ${t.effective} ${effectiveMoment(effectiveAt, "en")} · OpenBookings B.V.`).fillColor("#000000").moveDown();
  write(parseLegalMarkdown(markdown), 0);
  pdf.end();
  return done;
}
