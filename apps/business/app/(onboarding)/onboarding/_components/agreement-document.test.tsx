import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AgreementDocument, AgreementSection, OnlyInAll } from "./agreement-document";

function render(initialTab?: "payments" | "cancellation" | "data" | "all") {
  return renderToStaticMarkup(
    <AgreementDocument initialTab={initialTab}>
      <AgreementSection id="parties" number="1" title="Parties">PARTIES-TEXT</AgreementSection>
      <AgreementSection id="payments" number="4" title="Payments, Commission and Taxes">PAYMENTS-TEXT</AgreementSection>
      <OnlyInAll>CONTACT-TEXT</OnlyInAll>
      <AgreementSection id="annex-a" title="Annex A: Data Sharing Arrangement">DATA-TEXT</AgreementSection>
      <AgreementSection id="annex-b" title="Annex B: Cancellation Policy Tiers">CANCEL-TEXT</AgreementSection>
    </AgreementDocument>,
  );
}

describe("the agreement's section filter", () => {
  test("opens on Payments: only that section shows", () => {
    const html = render();
    expect(html).toContain("PAYMENTS-TEXT");
    for (const hidden of ["PARTIES-TEXT", "DATA-TEXT", "CANCEL-TEXT", "CONTACT-TEXT"]) expect(html).not.toContain(hidden);
  });

  test("Cancellation shows Annex B, Data shows Annex A", () => {
    expect(render("cancellation")).toContain("CANCEL-TEXT");
    expect(render("cancellation")).not.toContain("PAYMENTS-TEXT");
    expect(render("data")).toContain("DATA-TEXT");
    expect(render("data")).not.toContain("CANCEL-TEXT");
  });

  test("All sections shows everything", () => {
    const html = render("all");
    for (const shown of ["PARTIES-TEXT", "PAYMENTS-TEXT", "DATA-TEXT", "CANCEL-TEXT", "CONTACT-TEXT"]) expect(html).toContain(shown);
  });

  test("the four tabs", () => {
    const html = render();
    for (const label of ["Payments", "Cancellation", "Data", "All sections"]) expect(html).toContain(`>${label}<`);
  });
});
