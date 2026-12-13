import { describe, expect, test } from "bun:test";
import {
  companyFormErrors,
  companyFormValues,
  companyFormWarnings,
  companyLabels,
  emptyCompanyForm,
  fillFromVies,
  showsRestOfForm,
  vatFromInput,
  vatInputText,
  viesBadge,
  viesFill,
  viesMarks,
  withCountry,
  withNumbersFromVat,
  withVatNumber,
  type CompanyFormValues,
} from "./company-form";

const valid: CompanyFormValues = {
  legalName: "De Gouden Leeuw Hotels B.V.",
  vatNumber: "NL859371246B01",
  registrationNumber: "71920384",
  tin: "123456782",
  tinCountry: "",
  registrationCourt: "",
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
  test("local names for local numbers", () => {
    expect(companyLabels("NL")).toEqual({ registrationNumber: "KvK number", tin: "RSIN" });
    expect(companyLabels("BE")).toEqual({ registrationNumber: "Enterprise number", tin: "Enterprise number" });
    expect(companyLabels("DE")).toEqual({ registrationNumber: "Handelsregister", tin: "W-IdNr. or Steuernummer" });
    expect(companyLabels("EE")).toEqual({ registrationNumber: "Registry code", tin: "Registry code" });
  });
});

describe("the VAT number behind its prefix chip", () => {
  test("the input shows the number without the prefix", () => {
    expect(vatInputText("NL859371246B01", "NL")).toBe("859371246B01");
    expect(vatInputText("EL094014201", "GR")).toBe("094014201");
  });

  test("typed or pasted, with or without the prefix, it is stored once with it", () => {
    expect(vatFromInput("859371246B01", "NL")).toBe("NL859371246B01");
    expect(vatFromInput("NL 8593.7124-6B01", "NL")).toBe("NL859371246B01");
    expect(vatFromInput("094014201", "GR")).toBe("EL094014201");
    expect(vatFromInput("GR094014201", "GR")).toBe("EL094014201");
    expect(vatFromInput("", "NL")).toBe("");
  });
});

describe("numbers that follow the VAT number", () => {
  test("Belgium: the enterprise number is the VAT number's", () => {
    const be = { ...emptyCompanyForm(), registeredAddress: { ...emptyCompanyForm().registeredAddress, countryCode: "BE" } };
    const next = withNumbersFromVat(be, { ...be, vatNumber: "BE0123456749" });
    expect(next.registrationNumber).toBe("0123456749");
    expect(next.tin).toBe("0123456749");
  });

  test("Netherlands: the RSIN is prefilled, then follows the VAT number until the host changes it", () => {
    const first = withNumbersFromVat(emptyCompanyForm(), { ...emptyCompanyForm(), vatNumber: "NL123456782B01" });
    expect(first.tin).toBe("123456782");
    expect(first.registrationNumber).toBe("");
    const second = withNumbersFromVat(first, { ...first, vatNumber: "NL111222333B01" });
    expect(second.tin).toBe("111222333");
    const typed = { ...second, tin: "123456782" };
    expect(withNumbersFromVat(typed, { ...typed, vatNumber: "NL859371244B01" }).tin).toBe("123456782");
  });

  test("changing the country clears what VIES and the old VAT number filled in, and keeps typed text", () => {
    const fill = viesFill({ name: "Hôtel Le Sablon SRL", address: "Rue de Rollebeek 12\n1000 Bruxelles" }, "BE");
    const be: CompanyFormValues = {
      ...valid,
      legalName: "Hôtel Le Sablon SRL",
      vatNumber: "BE0123456749",
      registrationNumber: "0123456749",
      tin: "0123456749",
      registeredAddress: { line1: "Rue de Rollebeek 12", postalCode: "1000", city: "Bruxelles", countryCode: "BE" },
    };
    const nl = withCountry(be, "NL", fill, { locked: false });
    expect(nl.vatNumber).toBe("NL0123456749");
    expect(nl.legalName).toBe("");
    expect(nl.registeredAddress).toEqual({ line1: "", postalCode: "", city: "", countryCode: "NL" });
    expect(nl.registrationNumber).toBe("");
    expect(nl.fullName).toBe("Jane de Vries");
    // Typed by the host: kept.
    const typed = withCountry({ ...be, legalName: "Le Sablon" }, "NL", fill, { locked: false });
    expect(typed.legalName).toBe("Le Sablon");
    // After the agreement is accepted the legal name is locked: never cleared.
    expect(withCountry(be, "NL", fill, { locked: true }).legalName).toBe("Hôtel Le Sablon SRL");
  });

  test("a new VAT number clears what VIES gave for the old one, so the new answer can fill in", () => {
    const fill = viesFill({ name: "DE GOUDEN LEEUW HOTELS B.V.", address: "HERENGRACHT 00214\n1016BS AMSTERDAM" }, "NL");
    const filled = fillFromVies({ ...emptyCompanyForm(), vatNumber: "NL123456782B01" }, fill, { locked: false });
    const next = withVatNumber(filled, "NL111222333B01", fill, { locked: false });
    expect(next.legalName).toBe("");
    expect(next.registeredAddress).toEqual({ line1: "", postalCode: "", city: "", countryCode: "NL" });
    const other = viesFill({ name: "LANTERN HOTELS B.V.", address: "TESTGRACHT 1\n1015AA AMSTERDAM" }, "NL");
    expect(fillFromVies(next, other, { locked: false }).legalName).toBe("LANTERN HOTELS B.V.");
    // The host's edits stay; a locked name stays.
    expect(withVatNumber({ ...filled, legalName: "Leeuw B.V." }, "NL111222333B01", fill, { locked: false }).legalName).toBe(
      "Leeuw B.V.",
    );
    expect(withVatNumber(filled, "NL111222333B01", fill, { locked: true }).legalName).toBe("DE GOUDEN LEEUW HOTELS B.V.");
    // The same number, written differently, changes nothing.
    expect(withVatNumber(filled, "NL 123456782B01", fill, { locked: false }).legalName).toBe("DE GOUDEN LEEUW HOTELS B.V.");
  });
});

describe("filling in from VIES", () => {
  const fill = viesFill({ name: "DE GOUDEN LEEUW HOTELS B.V.", address: "HERENGRACHT 00214\n1016BS AMSTERDAM" }, "NL");

  test("empty fields get what VIES knows, marked as from VIES", () => {
    const filled = fillFromVies(emptyCompanyForm(), fill, { locked: false });
    expect(filled.legalName).toBe("DE GOUDEN LEEUW HOTELS B.V.");
    expect(filled.registeredAddress).toEqual({ line1: "HERENGRACHT 214", postalCode: "1016 BS", city: "AMSTERDAM", countryCode: "NL" });
    expect(viesMarks(filled, fill)).toEqual({ legalName: true, address: true });
    // The mark goes once the host changes the text.
    expect(viesMarks({ ...filled, legalName: "De Gouden Leeuw Hotels B.V." }, fill).legalName).toBe(false);
  });

  test("never over the host's text, never into a locked field", () => {
    const typed = { ...emptyCompanyForm(), legalName: "Leeuw B.V.", registeredAddress: { ...emptyCompanyForm().registeredAddress, city: "Utrecht" } };
    expect(fillFromVies(typed, fill, { locked: false })).toEqual(typed);
    expect(fillFromVies(emptyCompanyForm(), fill, { locked: true }).legalName).toBe("");
  });

  test("the rest of the form shows once VIES answered, or when the host typed more", () => {
    const vatOnly = withNumbersFromVat(emptyCompanyForm(), { ...emptyCompanyForm(), vatNumber: "NL123456782B01" });
    expect(showsRestOfForm(vatOnly, false)).toBe(false);
    expect(showsRestOfForm(vatOnly, true)).toBe(true);
    expect(showsRestOfForm({ ...vatOnly, fullName: "Jane" }, false)).toBe(true);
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
    expect(errors.tin).toBe("This number doesn't add up. Check it against your KvK extract.");
    expect(errors.vatNumber).toBe("The VAT number must start with your country's prefix");
    expect(companyFormErrors({ ...valid, tin: "12345678" }).tin).toBe("Enter the 9-digit RSIN");
  });

  test("an RSIN that isn't the VAT number's is a warning, not an error", () => {
    const fiscalUnity = { ...valid, vatNumber: "NL111222333B01", tin: "123456782" };
    expect(companyFormErrors(fiscalUnity)).toEqual({});
    expect(companyFormWarnings(fiscalUnity).tin).toContain("fiscal unity");
    expect(companyFormWarnings({ ...fiscalUnity, tin: "111222333" })).toEqual({});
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
