/** @jsxImportSource react */
import { expect, test } from "bun:test";
import { composeMail, type ComposeInput } from "./compose";
import { MailLink, Rows } from "./layout";
import { readable } from "./test-html";
import { instrumentHtml } from "./tracking/instrument";

const input: ComposeInput = {
  subject: "S <b>",
  preheader: "P",
  headline: "sign-in",
  facts: ["<b>&'"],
  button: { href: "https://openbookings.co/a?x=1&y=2", label: "Go" },
  details: <MailLink href="https://openbookings.co/other">o</MailLink>,
};

test("what people typed is shown as typed, never as markup", async () => {
  const { subject, html } = await composeMail(input);
  expect(subject).toBe("S <b>");
  expect(html).toContain("&lt;b&gt;&amp;");
  expect(html).not.toContain("<b>&");
  expect(readable(html)).toContain("&lt;b&gt;&amp;'");
  expect(html).toContain("https://openbookings.co/a?x=1&amp;y=2");
});

test("the headline is a picture that still reads with pictures off", async () => {
  const { html } = await composeMail(input);
  expect(html).toMatch(/<h1[^>]*><img[^>]*alt="Come on in\."/);
  const img = html.match(/<img[^>]*sign-in-v1\.png[^>]*>/)![0];
  expect(img).toContain("font-size:40px");
  expect(img).toContain("color:#f4efe6");
});

test("the facts come before the button, the details after it", async () => {
  const { html } = await composeMail(input);
  const at = (s: string) => html.indexOf(s);
  expect(at("&lt;b&gt;&amp;")).toBeLessThan(at(">Go<"));
  expect(at(">Go<")).toBeLessThan(at("https://openbookings.co/other"));
});

test("sentences are whole, Outlook's own markup stays, and the open pixel has its place", async () => {
  const { html } = await composeMail({ ...input, facts: [<>{2} nights at {"Hotel"}</>] });
  expect(html).toContain("2 nights at Hotel");
  expect(html).toContain("<!--[if mso]>");
  expect(html).toContain("</body>");
  expect(html).toContain('content="dark"');
  expect(html).not.toContain("[address]");
});

test("without a button there is no link to a page at all", async () => {
  const { html } = await composeMail({ ...input, button: undefined, details: undefined });
  expect(html).not.toMatch(/<a [^>]*href="http/);
});

test("the first tracked link is the button", async () => {
  const names: string[] = [];
  const { html } = await composeMail(input);
  instrumentHtml(html, {
    pixelUrl: "https://openbookings.co/e/o/x",
    isOwnUrl: (url) => new URL(url).host === "openbookings.co",
    trackedUrl: (destination, name) => {
      names.push(name);
      return destination;
    },
  });
  expect(names).toEqual(["cta", "link_2"]);
});

test("a row without an amount fills the line, one with an amount keeps it whole", async () => {
  const { html } = await composeMail({
    ...input,
    headline: "booking-confirmed",
    details: <Rows on="colour" rows={[{ label: "Deluxe", kind: "room" }, { label: "2 nights", amount: "€200.00" }, { label: "Total paid", amount: "€212.00", kind: "grand" }]} />,
  });
  expect(html).toMatch(/<td colSpan="2"[^>]*>Deluxe/i);
  expect(html).toMatch(/<td[^>]*white-space:nowrap[^>]*>€200\.00/);
  expect(html).toContain("#6d2236");
  // the night's light grey can't be read on cream
  expect(html).not.toContain("#b4b6c9");
});
