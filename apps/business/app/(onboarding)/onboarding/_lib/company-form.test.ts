import { describe, expect, test } from "bun:test";
import {
  companyFormErrors,
  companyFormValues,
  companyLabels,
  emptyCompanyForm,
  viesBadge,
  type CompanyFormValues,
} from "./company-form";

const valid: CompanyFormValues = {
  legalName: "De Gouden Leeuw Hotels B.V.",
  vatNumber: "NL859371246B01",
  registrationNumber: "71920384",
  tin: "123456782",
  registeredAddress: { line1: "Herengracht 214", postalCode: "1016 BS", city: "Amsterdam", countryCode: "NL" },
  fullName: "Jane de Vries",
  roleTitle: "General manager",
};

describe("company form values", () => {
  test("an empty form is Dutch until the host picks another country", () => {
    expect(emptyCompanyForm().registeredAddress.countryCode).toBe("NL");
  });

  test("prefills from what is stored, old wizard answers included", () => {
    const values = companyFormValues({ legalName: "Leeuw B.V.", registeredAddress: { city: "Utrecht" } });
    expect(values.legalName).toBe("Leeuw B.V.");
    expect(values.vatNumber).toBe("");
    expect(values.registeredAddress).toEqual({ line1: "", postalCode: "", city: "Utrecht", countryCode: "NL" });
  });
});

describe("labels (P5)", () => {
  test("KvK and RSIN for a Dutch company, generic names elsewhere", () => {
    expect(companyLabels("NL")).toEqual({ registrationNumber: "KvK", tin: "RSIN" });
    expect(companyLabels("BE")).toEqual({
      registrationNumber: "Company registration number",
      tin: "Tax identification number",
    });
  });
});

describe("validation messages, from the server's schema", () => {
  test("a complete Dutch company has none", () => {
    expect(companyFormErrors(valid)).toEqual({});
  });

  test("each missing field says what is missing", () => {
    const errors = companyFormErrors(emptyCompanyForm());
    expect(errors.legalName).toBe("Legal name is required");
    expect(errors["registeredAddress.city"]).toBe("City is required");
    expect(errors.fullName).toBe("Your name is required");
  });

  test("Dutch numbers are checked: KvK digits, RSIN elfproef, VAT prefix", () => {
    const errors = companyFormErrors({ ...valid, registrationNumber: "123", tin: "123456789", vatNumber: "BE0123456789" });
    expect(errors.registrationNumber).toBe("Enter the 8-digit KvK number");
    expect(errors.tin).toBe("Enter the RSIN: 9 digits, as on your KvK extract");
    expect(errors.vatNumber).toBe("The VAT number must start with your country's prefix");
  });
});

describe("the VIES badge", () => {
  test("verified shows the badge", () => {
    expect(viesBadge("verified")).toEqual({ kind: "verified", text: "✓ VIES" });
  });

  test("invalid blocks with a message", () => {
    expect(viesBadge("invalid")).toEqual({ kind: "invalid", text: "VIES doesn't know this VAT number." });
  });

  test("VIES down or not set up: nothing shown, nothing blocked", () => {
    expect(viesBadge("unavailable")).toBeNull();
    expect(viesBadge("not_configured")).toBeNull();
    expect(viesBadge(null)).toBeNull();
  });
});
