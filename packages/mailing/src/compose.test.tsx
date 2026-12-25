/** @jsxImportSource react */
import { beforeEach, describe, expect, test } from "bun:test";
import { composeMail, type ComposeInput } from "./compose";
import { Heading, MailLink, Para, Rows } from "./layout";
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

beforeEach(() => {
  delete process.env.EMAIL_PICTURES_URL;
});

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

test("nothing is loaded from another company: that would give it the reader's IP address", async () => {
  const { html } = await composeMail(input);
  const loaded = [...html.matchAll(/<(?:img|link)[^>]*(?:src|href)="([^"]*)"/g)].map((m) => new URL(m[1]!).host);
  expect(loaded.length).toBeGreaterThan(0);
  for (const host of loaded) expect(host).toBe("cdn.openbookings.co");
  expect(html).not.toMatch(/@import|@font-face|googleapis/);
});

test("a long address or error text breaks instead of widening the email", async () => {
  const long = "x".repeat(60);
  const { html } = await composeMail({
    ...input,
    facts: [long],
    details: (
      <>
        <Heading>{long}</Heading>
        <Para>{long}</Para>
        <Rows rows={[{ label: long, amount: "€1.00" }]} />
      </>
    ),
  });
  const holders = [...html.matchAll(new RegExp(`<(?:p|h2|td)([^>]*)>${long}`, "g"))];
  expect(holders).toHaveLength(4);
  for (const [, attributes] of holders) expect(attributes).toContain("word-break:break-word");
});

test("the picture comes from the folder in EMAIL_PICTURES_URL, between the button and the details", async () => {
  process.env.EMAIL_PICTURES_URL = " https://cdn.example/art/ ";
  const { html } = await composeMail(input);
  const img = html.match(/<img[^>]*cdn\.example[^>]*>/)![0];
  expect(img).toContain('src="https://cdn.example/art/sign-in.jpg"');
  // Decoration: a screen reader skips it, and with pictures off nothing shows.
  expect(img).toContain('alt=""');
  expect(html.indexOf(">Go<")).toBeLessThan(html.indexOf(img));
  expect(html.indexOf(img)).toBeLessThan(html.indexOf("https://openbookings.co/other"));
});

test("no folder set, or bad news: no picture", async () => {
  const pictures = (html: string) => [...html.matchAll(/<img/g)].length;
  expect(pictures((await composeMail(input)).html)).toBe(2);
  process.env.EMAIL_PICTURES_URL = "https://cdn.example/art";
  for (const headline of ["booking-cancelled", "refund-delayed", "review-removed", "delete-account", "payout-changed", "ticket-replied"] as const)
    expect(pictures((await composeMail({ ...input, headline })).html)).toBe(2);
});

describe("Gmail on iPhone inverts colours in dark mode, never pictures or gradients", () => {
  /** What sits inside the layers that turn the text back. */
  const layered = (html: string) => [...html.matchAll(/<div class="gmail-screen"><div class="gmail-difference">([\s\S]*?)<\/div><\/div>/g)].map((m) => m[1]!);

  test("the text and the button are turned back, the pictures are left out", async () => {
    process.env.EMAIL_PICTURES_URL = "https://cdn.example/art";
    const { html } = await composeMail(input);
    const [poster, details, ...more] = layered(html);
    expect(more).toEqual([]);
    expect(poster).toContain("&lt;b&gt;&amp;");
    expect(poster).toContain(">Go<");
    expect(details).toContain("https://openbookings.co/other");
    expect(`${poster}${details}`).not.toContain("<img");
    expect(html).toContain("linear-gradient(#12141f,#12141f)");
    expect(html).toContain("linear-gradient(#1d2036,#1d2036)");
  });

  test("only Gmail reads the rules: its body follows a <u>", async () => {
    const { html } = await composeMail(input);
    expect(html).toStartWith("<!DOCTYPE html><html");
    expect(html).toMatch(/<body class="body"/);
    for (const mode of ["screen", "difference"]) expect(html).toContain(`u + .body .gmail-${mode} { background: #000; mix-blend-mode: ${mode}; }`);
  });

  test("the cream details may turn dark: they hold no picture", async () => {
    const { html } = await composeMail({ ...input, headline: "booking-confirmed" });
    expect(layered(html)).toHaveLength(1);
    expect(html).toContain("linear-gradient(#6d2236,#6d2236)");
    expect(html).not.toContain("linear-gradient(#f4efe6");
  });
});
