import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { mockModules } from "@/lib/mock-modules";

await mockModules(import.meta.dir, {
  "../actions": () => ({ saveBillingDetails: async () => ({}), recheckVatId: async () => ({}) }),
}, ["../actions"]);

const { BillingDetailsForm } = await import("./billing-details-form");

const values = {
  legalName: "Hotel BV",
  addressLine1: "Herengracht 1",
  addressLine2: "",
  postalCode: "1015 AA",
  city: "Amsterdam",
  countryCode: "NL",
  vatId: "NL123456782B01",
  kvkNumber: "71920384",
  registrationCourt: "",
  tin: "123456782",
  tinCountry: "",
  billingEmail: "billing@hotel.test",
};
const countries = [
  { code: "DE", name: "Germany" },
  { code: "NL", name: "Netherlands" },
];
const render = (over: Partial<typeof values> = {}, canUpdate = true) =>
  renderToStaticMarkup(
    <BillingDetailsForm values={{ ...values, ...over }} countries={countries} vatStatus={{ state: "none", checkedOn: null }} canUpdate={canUpdate} />,
  );

describe("the country that issued the tax number", () => {
  test("the billing country by default, with a quiet link for another", () => {
    const html = render();
    expect(html).toContain("Tax number issued by another country?");
    expect(html).not.toContain('id="tinCountry"');
    expect(html).toContain('name="tinCountry" value=""');
    expect(html).toContain("RSIN");
  });

  test("another country shows the select, and the tax number is taken as given", () => {
    const html = render({ tinCountry: "DE", tin: "12/345/67890" });
    expect(html).toContain("Tax number issued by");
    expect(html).toContain('id="tinCountry"');
    expect(html).toContain('name="tinCountry" value="DE"');
    expect(html).toContain("Tax identification number");
  });

  test("a role that may only view gets no link", () => {
    expect(render({}, false)).not.toContain("Tax number issued by another country?");
  });
});

describe("what guests see", () => {
  test("the card says which details appear on the hotel's page", () => {
    expect(render()).toContain(
      "Guests see the company name, address, registration number and VAT number on your hotel&#x27;s page.",
    );
  });
});

describe("the registration number", () => {
  test("typed and required where the country has its own: the KvK number", () => {
    const html = render();
    expect(html).toContain("KvK number");
    expect(html).toMatch(/id="kvkNumber"[^>]*required/);
    expect(html).not.toContain("Company registration number (optional)");
  });

  test("taken from the VAT number where it holds it: Belgium", () => {
    const html = render({ countryCode: "BE", vatId: "BE0123456789", kvkNumber: "0123456789" });
    expect(html).toContain("Enterprise number");
    expect(html).toContain("Taken from your VAT number.");
    expect(html).not.toContain('id="kvkNumber"');
  });

  test("the tax number where they are one: Estonia", () => {
    const html = render({ countryCode: "EE", vatId: "EE100931558", tin: "10093155", kvkNumber: "10093155" });
    expect(html).toContain("The same as your Registry code.");
    expect(html).not.toContain('id="kvkNumber"');
  });
});

describe("the register court", () => {
  test("asked for a German company, next to the register number", () => {
    const html = render({ countryCode: "DE", vatId: "DE123456788", kvkNumber: "HRB 245871", registrationCourt: "Amtsgericht München" });
    expect(html).toContain("Register court");
    expect(html).toMatch(/id="registrationCourt"[^>]*placeholder="Amtsgericht München"|placeholder="Amtsgericht München"[^>]*id="registrationCourt"/);
    expect(html.indexOf('id="kvkNumber"')).toBeLessThan(html.indexOf('id="registrationCourt"'));
  });

  test("not asked elsewhere", () => {
    expect(render()).not.toContain('id="registrationCourt"');
  });
});
