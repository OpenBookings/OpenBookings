import { describe, expect, test } from "bun:test";
import {
  changedAgreementFields,
  companyData,
  countryCodeFor,
  euPropertyCountry,
  hotelData,
  isClientStep,
  parseDraft,
  validateStep,
} from "./step-data";

const company = {
  legalName: "De Gouden Leeuw Hotels B.V.",
  vatNumber: "NL 8593.7124-6B01",
  registrationNumber: "7192 0384",
  tin: "123456782",
  registeredAddress: { line1: "Herengracht 214", postalCode: "1016 BS", city: "Amsterdam", countryCode: "nl" },
  fullName: "Jane de Vries",
  roleTitle: "General manager",
};

const hotel = {
  name: "Hotel De Gouden Leeuw",
  rooms: 42,
  phone: "+31 20 123 4567",
  address: { streetAddress: "Herengracht 214", city: "Amsterdam", postalCode: "1016 BS", country: "NL" },
  coordinates: [4.89, 52.37] as [number, number],
};

function errors(step: "company" | "hotel", data: unknown): Record<string, string> {
  const result = validateStep(step, data);
  return result.ok ? {} : result.fieldErrors;
}

describe("step allow-list", () => {
  test("only the two steps the onboarding forms save", () => {
    expect(isClientStep("company")).toBe(true);
    expect(isClientStep("hotel")).toBe(true);
  });

  test("never the server-owned keys that share the same JSON, nor the old step keys", () => {
    // stripe_account_id is the payout account promotion.ts copies onto the
    // property; legal-n-boring holds the signed agreement.
    for (const step of [
      "stripe_account_id",
      "legal-n-boring",
      "core-info-text",
      "core-info-location",
      "completed_steps",
      "__proto__",
      "constructor",
      "toString",
      "",
      1,
      null,
      undefined,
    ]) {
      expect(isClientStep(step)).toBe(false);
      expect(parseDraft(step, { anything: 1 })).toBeNull();
      expect(validateStep(step as never, { anything: 1 }).ok).toBe(false);
    }
  });

  test("an attacker-chosen payout account is rejected, not stored", () => {
    expect(parseDraft("stripe_account_id", "acct_ATTACKER")).toBeNull();
  });
});

describe("drafts", () => {
  test("a partial draft is kept as typed, unknown fields dropped", () => {
    expect(parseDraft("company", { legalName: "Acme", vies: { valid: true }, stripe_account_id: "acct_x" })).toEqual({
      legalName: "Acme",
    });
    expect(parseDraft("hotel", { name: "Villa", rooms: 3 })).toEqual({ name: "Villa", rooms: 3 });
    expect(parseDraft("company", {})).toEqual({});
  });

  test("a draft may not hold the server's VIES result", () => {
    expect(parseDraft("company", { vies: { vatNumber: "NL1", valid: true } })).toEqual({});
  });

  test("oversized text and wrong types are refused", () => {
    expect(parseDraft("company", { legalName: "x".repeat(201) })).toBeNull();
    expect(parseDraft("hotel", { rooms: "many" })).toBeNull();
    expect(parseDraft("hotel", { coordinates: [200, 0] })).toBeNull();
    expect(parseDraft("company", null)).toBeNull();
  });
});

describe("company", () => {
  test("a complete Dutch company is accepted and stored compact", () => {
    const result = validateStep("company", company);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toEqual({
      ...company,
      vatNumber: "NL859371246B01",
      registrationNumber: "71920384",
      tin: "123456782",
      registeredAddress: { ...company.registeredAddress, countryCode: "NL" },
    });
  });

  test("every field is required", () => {
    const e = errors("company", {});
    for (const key of [
      "legalName",
      "vatNumber",
      "registrationNumber",
      "tin",
      "registeredAddress.line1",
      "registeredAddress.postalCode",
      "registeredAddress.city",
      "registeredAddress.countryCode",
      "fullName",
      "roleTitle",
    ]) {
      expect(e[key]).toBeDefined();
    }
  });

  test("the VAT number needs a prefix, and it must match the registered country", () => {
    expect(errors("company", { ...company, vatNumber: "859371246B01" }).vatNumber).toBeDefined();
    expect(errors("company", { ...company, vatNumber: "DE123456789" }).vatNumber).toContain("prefix");
  });

  test("Greece's VAT prefix is EL", () => {
    const greek = {
      ...company,
      vatNumber: "EL123456789",
      registrationNumber: "123456789000",
      tin: "123456789",
      registeredAddress: { ...company.registeredAddress, countryCode: "GR" },
    };
    expect(validateStep("company", greek).ok).toBe(true);
  });

  test("Dutch numbers are checked strictly: KvK 8 digits, RSIN with the elfproef", () => {
    expect(errors("company", { ...company, registrationNumber: "1234567" }).registrationNumber).toBeDefined();
    expect(errors("company", { ...company, tin: "123456789" }).tin).toBeDefined();
  });

  test("outside the Netherlands the numbers are taken as given", () => {
    const belgian = {
      ...company,
      vatNumber: "BE0123456789",
      registrationNumber: "0123.456.789",
      tin: "0123456789",
      registeredAddress: { line1: "Grote Markt 1", postalCode: "1000", city: "Brussel", countryCode: "BE" },
    };
    const result = validateStep("company", belgian);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.registrationNumber).toBe("0123.456.789");
  });

  test("the registered address must be in the EU", () => {
    expect(
      errors("company", { ...company, registeredAddress: { ...company.registeredAddress, countryCode: "CH" } })[
        "registeredAddress.countryCode"
      ],
    ).toBeDefined();
  });

  test("names must be a single line", () => {
    expect(errors("company", { ...company, legalName: "Acme\nEvil" }).legalName).toBeDefined();
  });
});

describe("hotel", () => {
  test("a complete hotel is accepted", () => {
    const result = validateStep("hotel", hotel);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual(hotel);
  });

  test("name, rooms, phone for guests and the address are required; the pin is not", () => {
    const e = errors("hotel", {});
    for (const key of ["name", "rooms", "phone", "address.streetAddress", "address.city", "address.postalCode", "address.country"]) {
      expect(e[key]).toBeDefined();
    }
    expect(validateStep("hotel", { ...hotel, coordinates: null }).ok).toBe(true);
  });

  test("rooms is a whole number from 1 to 2000", () => {
    for (const rooms of [0, -1, 2001, 4.5]) {
      expect(errors("hotel", { ...hotel, rooms }).rooms).toBeDefined();
    }
  });

  test("a phone number for guests has digits a guest can call", () => {
    expect(errors("hotel", { ...hotel, phone: "call us" }).phone).toBeDefined();
    expect(errors("hotel", { ...hotel, phone: "12" }).phone).toBeDefined();
  });

  test("the hotel must be in the EU", () => {
    expect(errors("hotel", { ...hotel, address: { ...hotel.address, country: "CH" } })["address.country"]).toBeDefined();
  });

  test("coordinates must be a [lng, lat] pair on the globe", () => {
    for (const coordinates of [[200, 0], [0, 91], [1], [1, 2, 3], ["1", "2"], [Number.NaN, 0]]) {
      expect(validateStep("hotel", { ...hotel, coordinates }).ok).toBe(false);
    }
  });
});

describe("euPropertyCountry", () => {
  test("accepts EU country codes in any case", () => {
    expect(euPropertyCountry("nl")).toBe("NL");
    expect(euPropertyCountry(" DE ")).toBe("DE");
  });

  test("refuses countries outside the EU and anything that isn't a code", () => {
    for (const raw of ["CH", "GB", "NO", "IS", "Netherlands", "", null, undefined]) {
      expect(euPropertyCountry(raw)).toBeNull();
    }
  });
});

describe("legacy fallbacks", () => {
  const legal = {
    legalCompanyName: "Old BV",
    fullName: "Old Name",
    roleTitle: "Owner",
    vatNumber: "NL123456789B01",
    cocNumber: "12345678",
  };

  test("the company step is prefilled from the old legal step", () => {
    expect(companyData({ "legal-n-boring": legal })).toEqual({
      legalName: "Old BV",
      fullName: "Old Name",
      roleTitle: "Owner",
      vatNumber: "NL123456789B01",
      registrationNumber: "12345678",
    });
  });

  test("what the host saved wins, even a cleared field", () => {
    expect(companyData({ "legal-n-boring": legal, company: { legalName: "New BV", roleTitle: "" } })).toMatchObject({
      legalName: "New BV",
      roleTitle: "",
      fullName: "Old Name",
    });
  });

  test("an old row still lacks the RSIN and registered address, so the company step is not finished", () => {
    expect(validateStep("company", companyData({ "legal-n-boring": legal })).ok).toBe(false);
  });

  test("the hotel step is prefilled from the old name and address, the country name turned into a code", () => {
    expect(
      hotelData({
        "core-info-text": { displayName: "Villa", tagline: "t", description: "d", houseRulesText: "" },
        "core-info-location": {
          streetAddress: "1 Main St",
          city: "Amsterdam",
          country: "Netherlands",
          postalCode: "1011AB",
          coordinates: [4.9, 52.37],
        },
      }),
    ).toEqual({
      name: "Villa",
      address: { streetAddress: "1 Main St", city: "Amsterdam", postalCode: "1011AB", country: "NL" },
      coordinates: [4.9, 52.37],
    });
  });

  test("an old row has no room count or phone, so the hotel step is not finished", () => {
    expect(validateStep("hotel", hotelData({ "core-info-text": { displayName: "Villa" } })).ok).toBe(false);
  });

  test("countryCodeFor", () => {
    expect(countryCodeFor("nl")).toBe("NL");
    expect(countryCodeFor("Germany")).toBe("DE");
    expect(countryCodeFor("Atlantis")).toBe("Atlantis");
  });
});

describe("changedAgreementFields", () => {
  test("names the fields the accepted agreement names that would change", () => {
    const current = { legalName: "Acme BV", fullName: "Jane", roleTitle: "Director", tin: "1" };
    expect(changedAgreementFields(current, { legalName: "Acme BV ", fullName: "Jane", roleTitle: "Director" })).toEqual([]);
    expect(changedAgreementFields(current, { legalName: "Other BV", fullName: "Jane", roleTitle: "CEO" })).toEqual([
      "legalName",
      "roleTitle",
    ]);
  });
});
