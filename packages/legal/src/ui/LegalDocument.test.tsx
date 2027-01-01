import { expect, test } from "bun:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LegalDocument } from "./LegalDocument";
import { effectiveMoment } from "./strings";

const text = (props: Partial<ComponentProps<typeof LegalDocument>> = {}) =>
  html(props).replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, "").replace(/&ensp;|\u2002/g, " ");
const html = (props: Partial<ComponentProps<typeof LegalDocument>> = {}) =>
  renderToStaticMarkup(
    <LegalDocument
      title="Terms"
      version="2.0"
      locale="en"
      dates={{ effectiveAt: new Date("2027-02-28T23:00:00Z") }}
      status="in_force"
      translationStatus="translated"
      currentHref="/legal/en/terms"
      backHref="/"
      {...props}
    >
      <p>Body</p>
    </LegalDocument>,
  );

test("a version starts at midnight in Amsterdam, in winter, in summer and in every language", () => {
  expect(effectiveMoment(new Date("2027-02-28T23:00:00Z"), "en")).toBe("1 March 2027, 00:00 (Amsterdam)");
  expect(effectiveMoment(new Date("2027-06-30T22:00:00Z"), "en")).toBe("1 July 2027, 00:00 (Amsterdam)");
  expect(effectiveMoment(new Date("2027-02-28T23:00:00Z"), "nl")).toBe("1 maart 2027, 00:00 (Amsterdam)");
  expect(effectiveMoment(new Date("2027-02-28T23:00:00Z"), "fr")).toBe("1 mars 2027, 00:00 (Amsterdam)");
});

test("dates from the repo read as they always did", () => {
  expect(text({ dates: { lastUpdated: "2026-09-21", effectiveFrom: "2026-08-01" } })).toContain(
    "Last updated: 21 September 2026 · Effective: 1 August 2026 · Version 2.0",
  );
});

test("a version in force shows when it took effect, and no notice", () => {
  const page = text();
  expect(page).toContain("Effective: 1 March 2027, 00:00 (Amsterdam) · Version 2.0");
  for (const notice of ["Superseded", "Withdrawn", "Not in force", "New version", "Unreviewed", "All versions"]) expect(page).not.toContain(notice);
});

test("an old version says what it is still for, and links to the current one", () => {
  expect(text({ status: "replaced" })).toContain("You are reading version 2.0, kept available because it governs anything agreed while it was in force. The current version applies");
  expect(text({ status: "replaced", archivedReason: "so you can read it" })).toContain("kept available so you can read it. The current version applies");
  expect(html({ status: "replaced" })).toContain('href="/legal/en/terms"');
});

test("an upcoming and a withdrawn version say so", () => {
  expect(text({ status: "upcoming" })).toContain("Not in force yetTakes effect on 1 March 2027, 00:00 (Amsterdam).");
  expect(text({ status: "withdrawn" })).toContain("WithdrawnThis version never took effect.");
});

test("the current text announces the next version, with both links", () => {
  const props = { upcoming: { effectiveAt: new Date("2027-06-30T22:00:00Z"), href: "/v/3.0", compareHref: "/compare/2.0...3.0" } };
  expect(text(props)).toContain("New version from 1 July 2027, 00:00 (Amsterdam)");
  expect(html(props)).toContain('href="/v/3.0"');
  expect(html(props)).toMatch(/<a[^>]*rel="nofollow"[^>]*href="\/compare\/2\.0\.\.\.3\.0"|<a[^>]*href="\/compare\/2\.0\.\.\.3\.0"[^>]*rel="nofollow"/);
  expect(text({ ...props, locale: "nl" })).toContain("Nieuwe versie vanaf 1 juli 2027, 00:00 (Amsterdam)");
});

test("a draft translation links to the text that counts; languages only when there is a choice", () => {
  const page = html({ locale: "nl", translationStatus: "draft", authoritativeHref: "/legal/en/terms" });
  expect(page).toContain("Engelse versie");
  expect(page).not.toContain("Nederlands</span>");
  const languages = [
    { locale: "en" as const, href: "/legal/en/terms" },
    { locale: "nl" as const, href: "/legal/nl/terms" },
  ];
  expect(html({ languages })).toContain("Nederlands</span>");
});
