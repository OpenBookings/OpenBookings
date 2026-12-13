import { describe, expect, test } from "bun:test";
import {
  changedAgreementFields,
  companyData,
  countryCodeFor,
  euPropertyCountry,
  hotelData,
  isClientStep,
  parseDraft,
  storedCompanyProblems,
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
      // The TIN's country defaults to the company's; no court outside Germany.
      tinCountry: "NL",
      registrationCourt: "",
      registeredAddress: { ...company.registeredAddress, countryCode: "NL" },
    });
  });

  test("every field is required", () => {
    const e = errors("company", {});
    for (const key of [
      "legalName",
      "vatNumber",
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

  test("Greece's VAT prefix is EL; the AFM comes from it, the GEMI number is typed", () => {
    const greek = {
      ...company,
      vatNumber: "EL123456789",
      registrationNumber: "123456789000",
      tin: "",
      registeredAddress: { ...company.registeredAddress, countryCode: "GR" },
    };
    const result = validateStep("company", greek);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.tin).toBe("123456789");
    expect(errors("company", { ...greek, vatNumber: "GR123456789" }).vatNumber).toContain("prefix");
  });

  test("Dutch numbers are checked strictly: KvK 8 digits, RSIN with the elfproef", () => {
    expect(errors("company", { ...company, registrationNumber: "1234567" }).registrationNumber).toBe("Enter the 8-digit KvK number");
    expect(errors("company", { ...company, tin: "123456789" }).tin).toBe(
      "This number doesn't add up. Check it against your KvK extract.",
    );
    expect(errors("company", { ...company, tin: "" }).tin).toBe("RSIN is required");
    expect(errors("company", { ...company, vatNumber: "NL85937124B01" }).vatNumber).toBe(
      "Check the VAT number. It looks like NL859371244B01",
    );
  });

  test("an RSIN other than the VAT number's passes (a fiscal unity); the form only warns", () => {
    expect(validateStep("company", { ...company, vatNumber: "NL111222333B01", tin: "123456782" }).ok).toBe(true);
  });

  test("Belgium: both numbers come from the VAT number, whatever the browser sent", () => {
    const belgian = {
      ...company,
      vatNumber: "BE 0123.456.749",
      registrationNumber: "9999",
      tin: "something else",
      registeredAddress: { line1: "Grote Markt 1", postalCode: "1000", city: "Brussel", countryCode: "BE" },
    };
    const result = validateStep("company", belgian);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.registrationNumber).toBe("0123456749");
      expect(result.data.tin).toBe("0123456749");
    }
    expect(errors("company", { ...belgian, vatNumber: "BE12345" }).vatNumber).toBe(
      "Check the VAT number. It looks like BE0123456749",
    );
  });

  test("Germany: court and register number, and a W-IdNr. or Steuernummer, checked for format", () => {
    const german = {
      ...company,
      vatNumber: "DE123456788",
      registrationNumber: "hrb 245871",
      registrationCourt: " Amtsgericht München ",
      tin: "DE 123456788 00001",
      registeredAddress: { line1: "Maximilianstraße 17", postalCode: "80539", city: "München", countryCode: "DE" },
    };
    const result = validateStep("company", german);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toMatchObject({
        registrationNumber: "HRB 245871",
        registrationCourt: "Amtsgericht München",
        tin: "DE123456788-00001",
        tinCountry: "DE",
      });
    }
    const e = errors("company", { ...german, registrationCourt: "", registrationNumber: "245871", tin: "12345" });
    expect(e.registrationCourt).toBe("Registergericht is required");
    expect(e.registrationNumber).toBe("Enter the register number, for example HRB 245871");
    expect(e.tin).toContain("W-IdNr.");
  });

  test("Estonia: one registry code fills both numbers, with its check digit", () => {
    const estonian = {
      ...company,
      vatNumber: "EE100931558",
      registrationNumber: "",
      tin: "12345678",
      registeredAddress: { line1: "Narva mnt 5", postalCode: "10117", city: "Tallinn", countryCode: "EE" },
    };
    const result = validateStep("company", estonian);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toMatchObject({ registrationNumber: "12345678", tin: "12345678" });
    expect(errors("company", { ...estonian, tin: "12345679" }).tin).toBe(
      "This number doesn't add up. Check it against your e-Business Register entry.",
    );
    expect(errors("company", { ...estonian, tin: "1234567" }).tin).toBe("Enter the 8-digit registry code");
  });

  test("Hungary: the 11-digit adószám, its first 8 checked, kept with dashes", () => {
    const hungarian = {
      ...company,
      vatNumber: "HU10484878",
      registrationNumber: "0110040944",
      tin: "10484878 2 44",
      registeredAddress: { line1: "Gyömrői út 19-21", postalCode: "1103", city: "Budapest", countryCode: "HU" },
    };
    const result = validateStep("company", hungarian);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toMatchObject({ registrationNumber: "01-10-040944", tin: "10484878-2-44" });
    expect(errors("company", { ...hungarian, tin: "10484878" }).tin).toContain("11-digit");
    expect(errors("company", { ...hungarian, tin: "10484879-2-44" }).tin).toContain("doesn't add up");
  });

  test("a tax number from another country is taken as given", () => {
    const result = validateStep("company", { ...company, tin: "DE 12/345/67890", tinCountry: "de" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toMatchObject({ tin: "DE 12/345/67890", tinCountry: "DE" });
    expect(errors("company", { ...company, tinCountry: "US" }).tinCountry).toBeDefined();
  });

  test("the country's checks show with the other messages, not after them", () => {
    const e = errors("company", { ...company, legalName: "", tin: "123456789" });
    expect(e.legalName).toBeDefined();
    expect(e.tin).toBeDefined();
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

describe("storedCompanyProblems: a finished company under the current rules", () => {
  const stored = {
    legalName: "Lantern Hotels B.V.",
    vatNumber: "NL000000001B01",
    registrationNumber: "00000001",
    tin: "111222333",
    registeredAddress: { line1: "Testgracht 1", postalCode: "1015 AA", city: "Amsterdam", countryCode: "NL" },
  };

  test("the seeded Dutch company passes (testing/seed/01_accounts.sql)", () => {
    expect(storedCompanyProblems(stored)).toEqual({});
  });

  test("the seeded host part-way through onboarding still has a finished company step", () => {
    // Her RSIN isn't the one in her VAT number: a warning in the form, not an error.
    const femke = {
      legalName: "Harbour Light Hotels B.V.",
      vatNumber: "NL000000002B01",
      registrationNumber: "00000002",
      tin: "123456782",
      registeredAddress: { line1: "Testkade 4", postalCode: "3011 AA", city: "Rotterdam", countryCode: "NL" },
      fullName: "Femke Mulder",
      roleTitle: "Operations manager",
    };
    expect(validateStep("company", femke).ok).toBe(true);
  });

  test("a TIN that fails its check, or isn't the VAT number's where the VAT number holds it", () => {
    expect(Object.keys(storedCompanyProblems({ ...stored, tin: "123456789" }))).toEqual(["tin"]);
    const belgian = {
      ...stored,
      vatNumber: "BE0123456749",
      registrationNumber: "0123456749",
      registeredAddress: { ...stored.registeredAddress, countryCode: "BE" },
    };
    expect(Object.keys(storedCompanyProblems({ ...belgian, tin: "BE0123456749" }))).toEqual(["tin"]);
    expect(storedCompanyProblems({ ...belgian, tin: "0123.456.749" })).toEqual({});
  });

  test("a registration number that is missing or fails its country's rule, and Germany's court", () => {
    expect(Object.keys(storedCompanyProblems({ ...stored, registrationNumber: "" }))).toEqual(["registrationNumber"]);
    expect(Object.keys(storedCompanyProblems({ ...stored, registrationNumber: "1234" }))).toEqual(["registrationNumber"]);
    const german = {
      ...stored,
      vatNumber: "DE123456788",
      tin: "DE123456788-00001",
      registeredAddress: { ...stored.registeredAddress, countryCode: "DE" },
    };
    expect(Object.keys(storedCompanyProblems({ ...german, registrationNumber: "12345", registrationCourt: "Amtsgericht München" }))).toEqual([
      "registrationNumber",
    ]);
    expect(Object.keys(storedCompanyProblems({ ...german, registrationNumber: "HRB 245871" }))).toEqual(["registrationCourt"]);
    expect(storedCompanyProblems({ ...german, registrationNumber: "HRB 245871", registrationCourt: "Amtsgericht München" })).toEqual({});
  });

  test("a registration number the VAT number holds must be that number", () => {
    const belgian = {
      ...stored,
      vatNumber: "BE0123456749",
      tin: "0123456749",
      registeredAddress: { ...stored.registeredAddress, countryCode: "BE" },
    };
    expect(storedCompanyProblems({ ...belgian, registrationNumber: "0123.456.749" })).toEqual({});
    expect(storedCompanyProblems({ ...belgian, registrationNumber: "0999999999" })).toEqual({
      registrationNumber: "The Enterprise number is the one in your VAT number",
    });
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
