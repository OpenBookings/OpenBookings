import { describe, expect, test } from "bun:test";
import { EU_COUNTRY_CODES } from "@openbookings/billing/vat";
import { elfproef, hungarianTaxBase, ico, irishTaxReference, luhn, mod11TwoStage } from "./checksums";
import { checksumMessage, companyRules, numbersFromVat, vatPrefix, type Typed } from "./index";
import { parseViesAddress } from "./vies-address";

/**
 * The check-digit algorithms: each against numbers of real companies (or the
 * standard published examples), numbers built from the algorithm's
 * definition, and a changed digit that must fail. A wrong algorithm would
 * block real hotels, so every one is pinned here.
 */
describe("check digits", () => {
  test("NL RSIN, elfproef", () => {
    // 9·1 + 8·1 + 7·1 + 6·2 + 5·2 + 4·2 + 3·3 + 2·3 − 3 = 66 = 6·11
    expect(elfproef("111222333")).toBe(true);
    expect(elfproef("123456782")).toBe(true);
    expect(elfproef("123456789")).toBe(false);
    expect(elfproef("000000000")).toBe(false);
  });

  test("IT codice fiscale / partita IVA, Luhn", () => {
    expect(luhn("00743110157")).toBe(true); // the standard example
    expect(luhn("00159560366")).toBe(true); // Ferrari S.p.A.
    expect(luhn("00905811006")).toBe(true); // Eni S.p.A.
    expect(luhn("00743110158")).toBe(false);
  });

  test("EE registry code and LT company code, two-stage mod 11", () => {
    expect(mod11TwoStage("12417834")).toBe(true); // Bolt Technology OÜ
    expect(mod11TwoStage("10856624")).toBe(true); // Skype Technologies OÜ
    expect(mod11TwoStage("110053842")).toBe(true); // AB Lietuvos geležinkeliai
    expect(mod11TwoStage("121215434")).toBe(true); // Telia Lietuva AB
    // Built: 1000006 weighted 1..7 is 43, mod 11 = 10; weighted 3..9 it is 57, mod 11 = 2.
    expect(mod11TwoStage("10000062")).toBe(true);
    expect(mod11TwoStage("10000061")).toBe(false);
    // Built: both stages 10, so the check digit is 0.
    expect(mod11TwoStage("100000080")).toBe(true);
    expect(mod11TwoStage("12417835")).toBe(false);
    expect(mod11TwoStage("110053843")).toBe(false);
  });

  test("CZ and SK IČO, mod 11 weighted 8..2", () => {
    expect(ico("25596641")).toBe(true); // the standard Czech example
    expect(ico("31322832")).toBe(true); // Slovnaft, a.s.
    expect(ico("31322833")).toBe(false);
  });

  test("HU adószám base, weights 9, 7, 3, 1", () => {
    expect(hungarianTaxBase("12892312")).toBe(true); // the standard example
    expect(hungarianTaxBase("10484878")).toBe(true); // Richter Gedeon Nyrt.
    expect(hungarianTaxBase("10484879")).toBe(false);
  });

  test("IE tax reference, mod 23", () => {
    expect(irishTaxReference("6433435F")).toBe(true); // the standard example
    expect(irishTaxReference("3628739UA")).toBe(true); // with a second letter
    expect(irishTaxReference("8D79739I")).toBe(true); // the old shape
    expect(irishTaxReference("6433435E")).toBe(false);
    expect(irishTaxReference("8D79739J")).toBe(false);
  });
});

const typed = (rule: unknown) => rule as Typed;

describe("every EU country has rules", () => {
  test("27 countries, the VAT prefix EL for Greece", () => {
    for (const code of EU_COUNTRY_CODES) {
      const rules = companyRules(code);
      expect(rules.country).toBe(code);
      expect(rules.vatPrefix).toBe(vatPrefix(code));
      // The placeholder example has the shape the form asks for.
      expect(rules.vatFormat.test(rules.vatExample)).toBe(true);
      expect(rules.tinHelp).toContain("DAC7");
    }
    expect(companyRules("GR").vatPrefix).toBe("EL");
    expect(companyRules("DE").vatLabel).toBe("VAT number (USt-IdNr.)");
  });

  test("VIES shares names and addresses everywhere but Germany, Spain, Cyprus and Malta", () => {
    const silent = EU_COUNTRY_CODES.filter((c) => !companyRules(c).viesSharesNameAndAddress).sort();
    expect(silent).toEqual(["CY", "DE", "ES", "MT"]);
  });

  test("every typed example passes its own rule", () => {
    for (const code of EU_COUNTRY_CODES) {
      const { registration, tin } = companyRules(code);
      if (registration.kind === "typed") expect([code, registration.check(registration.example)]).toEqual([code, "ok"]);
      if (tin.kind !== "from-vat") expect([code, tin.check(tin.example)]).toEqual([code, "ok"]);
    }
  });
});

describe("group A: the VAT number holds the TIN", () => {
  const cases: [string, string, { registrationNumber: string | null; tin: string }][] = [
    ["BE", "BE0123456749", { registrationNumber: "0123456749", tin: "0123456749" }],
    ["BG", "BG123456789", { registrationNumber: "123456789", tin: "123456789" }],
    ["CZ", "CZ25596641", { registrationNumber: "25596641", tin: "25596641" }],
    ["DK", "DK13585628", { registrationNumber: "13585628", tin: "13585628" }],
    ["GR", "EL094014201", { registrationNumber: null, tin: "094014201" }],
    ["ES", "ESB12345678", { registrationNumber: "B12345678", tin: "B12345678" }],
    ["FI", "FI20774740", { registrationNumber: "20774740", tin: "20774740" }],
    ["FR", "FR40303265045", { registrationNumber: "303265045", tin: "303265045" }],
    ["HR", "HR33392005961", { registrationNumber: null, tin: "33392005961" }],
    ["LV", "LV40003012345", { registrationNumber: "40003012345", tin: "40003012345" }],
    ["PL", "PL5260250274", { registrationNumber: null, tin: "5260250274" }],
    ["PT", "PT501964843", { registrationNumber: "501964843", tin: "501964843" }],
    ["RO", "RO18547290", { registrationNumber: null, tin: "18547290" }],
    ["SE", "SE556677889901", { registrationNumber: "5566778899", tin: "5566778899" }],
    ["SI", "SI12345679", { registrationNumber: null, tin: "12345679" }],
    ["SK", "SK2020317068", { registrationNumber: null, tin: "2020317068" }],
  ];
  for (const [country, vat, expected] of cases) {
    test(`${country}: ${vat}`, () => {
      const rules = companyRules(country);
      expect(rules.tin.kind).toBe("from-vat");
      expect(numbersFromVat(rules, vat)).toEqual(expected);
    });
  }

  test("shown the way they are written", () => {
    const show = (c: string, v: string) => {
      const r = companyRules(c).registration;
      return r.kind === "from-vat" ? r.display(v) : null;
    };
    expect(show("BE", "0123456749")).toBe("0123.456.749");
    expect(show("FI", "20774740")).toBe("2077474-0");
    expect(show("SE", "5566778899")).toBe("556677-8899");
    expect(show("FR", "303265045")).toBe("303 265 045");
  });

  test("a VAT number of the wrong shape gives nothing to take", () => {
    expect(numbersFromVat(companyRules("BE"), "BE123")).toEqual({ registrationNumber: null, tin: null });
    expect(numbersFromVat(companyRules("SE"), "SE556677889902")).toEqual({ registrationNumber: null, tin: null });
    expect(numbersFromVat(companyRules("GR"), "GR094014201")).toEqual({ registrationNumber: null, tin: null });
  });
});

describe("group B: the VAT number usually holds the TIN", () => {
  test("prefilled from the VAT number", () => {
    expect(numbersFromVat(companyRules("NL"), "NL123456782B01").tin).toBe("123456782");
    expect(numbersFromVat(companyRules("IT"), "IT00743110157").tin).toBe("00743110157");
    expect(numbersFromVat(companyRules("HU"), "HU12892312").tin).toBe("12892312");
    expect(numbersFromVat(companyRules("IE"), "IE6433435F").tin).toBe("6433435F");
    for (const c of ["NL", "IT", "HU", "IE"]) expect(companyRules(c).tin.kind).toBe("usually-from-vat");
  });

  test("NL: RSIN with the elfproef, KvK 8 digits", () => {
    const { tin, registration } = companyRules("NL");
    expect(tin.kind === "usually-from-vat" && tin.check("1234.56.782")).toBe("ok");
    expect(typed(tin).check("12345678")).toBe("format");
    expect(typed(tin).check("123456789")).toBe("checksum");
    expect(typed(registration).check("7192 0384")).toBe("ok");
    expect(typed(registration).check("7192038")).toBe("format");
    expect(typed(registration).check("00000000")).toBe("format");
    expect(checksumMessage(companyRules("NL"))).toBe("This number doesn't add up. Check it against your KvK extract.");
  });

  test("IT: codice fiscale with Luhn, REA as MI-1234567", () => {
    const { tin, registration } = companyRules("IT");
    expect(typed(tin).check("00159560366")).toBe("ok");
    expect(typed(tin).check("0015956036")).toBe("format");
    expect(typed(tin).check("00159560367")).toBe("checksum");
    expect(typed(registration).check("mi 1234567")).toBe("ok");
    expect(typed(registration).normalize("mi 1234567")).toBe("MI-1234567");
    expect(typed(registration).check("MI-12345678")).toBe("format");
  });

  test("HU: 11 digits, the first 8 checked, stored with dashes", () => {
    const { tin, registration } = companyRules("HU");
    expect(typed(tin).check("10484878-2-44")).toBe("ok");
    expect(typed(tin).normalize("10484878244")).toBe("10484878-2-44");
    expect(typed(tin).check("10484878")).toBe("format");
    expect(typed(tin).check("10484879-2-44")).toBe("checksum");
    expect(typed(registration).check("01-10-040944")).toBe("ok");
    expect(typed(registration).normalize("0110040944")).toBe("01-10-040944");
    expect(typed(registration).check("01-10-04094")).toBe("format");
  });

  test("IE: TRN with mod 23, CRO up to 7 digits", () => {
    const { tin, registration } = companyRules("IE");
    expect(typed(tin).check("6433435f")).toBe("ok");
    expect(typed(tin).check("643343F")).toBe("format");
    expect(typed(tin).check("6433435G")).toBe("checksum");
    expect(typed(registration).check("123456")).toBe("ok");
    expect(typed(registration).check("12345678")).toBe("format");
  });
});

describe("group C and typed registration numbers", () => {
  const cases: [country: string, field: "registration" | "tin", ok: string, format: string, checksum?: string][] = [
    ["AT", "registration", "FN 122119m", "FN 1234567m"],
    ["AT", "tin", "12-345/6789", "12-345/678"],
    ["DE", "registration", "HRB 245871", "HRX 245871"],
    ["DE", "tin", "DE123456788-00001", "DE123456788-0001"],
    ["DE", "tin", "143/123/45678", "143/123"],
    ["EE", "tin", "12417834", "1241783", "12417835"],
    ["LT", "tin", "110053842", "11005384", "110053843"],
    ["LU", "registration", "B123456", "B1234567"],
    ["LU", "tin", "20012345678", "2001234567"],
    ["MT", "registration", "C 12345", "C1234567"],
    ["MT", "tin", "123456789", "12345678"],
    ["CY", "registration", "HE 165", "HE1234567"],
    ["CY", "tin", "12345678X", "123456789"],
    ["GR", "registration", "123456789000", "12345678"],
    ["HR", "registration", "080123456", "0801234"],
    ["PL", "registration", "0000123456", "123456"],
    ["RO", "registration", "J40/1234/2005", "40/1234/2005"],
    ["RO", "registration", "J2024012345000", "X2024012345000"],
    ["SI", "registration", "5300231000", "53002310"],
    ["SI", "registration", "5300231", "530023"],
    ["SK", "registration", "31322832", "3132283", "31322833"],
  ];
  for (const [country, field, ok, format, checksum] of cases) {
    test(`${country} ${field}: ${ok}`, () => {
      const rule = typed(companyRules(country)[field]);
      expect(rule.check(ok)).toBe("ok");
      expect(rule.check(format)).toBe("format");
      if (checksum) expect(rule.check(checksum)).toBe("checksum");
    });
  }

  test("stored in the usual written form where that is the norm", () => {
    expect(typed(companyRules("DE").registration).normalize("hrb245871")).toBe("HRB 245871");
    expect(typed(companyRules("DE").registration).normalize("HRB 12345 b")).toBe("HRB 12345 B");
    expect(typed(companyRules("DE").tin).normalize("DE 123456788 00001")).toBe("DE123456788-00001");
    expect(typed(companyRules("DE").tin).normalize("143/123/45678")).toBe("14312345678");
    expect(typed(companyRules("AT").registration).normalize("122119 M")).toBe("FN 122119m");
    expect(typed(companyRules("LU").registration).normalize("b 123456")).toBe("B123456");
  });

  test("Germany's register number belongs to a court", () => {
    const registration = companyRules("DE").registration;
    expect(registration.kind === "typed" && registration.court?.example).toBe("Amtsgericht München");
  });

  test("Estonia and Lithuania: one number for both", () => {
    expect(companyRules("EE").registration.kind).toBe("same-as-tin");
    expect(companyRules("LT").registration.kind).toBe("same-as-tin");
  });
});

describe("a TIN issued by another country", () => {
  test("is typed and taken as given; the company's own numbers stay", () => {
    const rules = companyRules("BE", "DE");
    expect(rules.tin.kind).toBe("typed");
    expect(typed(rules.tin).check("12/345/67890")).toBe("ok");
    expect(rules.registration.kind).toBe("from-vat");
  });

  test("in Estonia the registry code then gets its own field, still checked", () => {
    const rules = companyRules("EE", "FI");
    expect(rules.registration.kind).toBe("typed");
    expect(typed(rules.registration).check("12417835")).toBe("checksum");
  });

  test("the company's own country is no exception", () => {
    expect(companyRules("NL", "NL").tin.kind).toBe("usually-from-vat");
    expect(companyRules("NL", "").tin.kind).toBe("usually-from-vat");
  });
});

describe("the VIES address", () => {
  const cases: [string, string, { line1: string; postalCode: string; city: string }][] = [
    ["NL", "HERENGRACHT 00214\n1016BS AMSTERDAM\n", { line1: "HERENGRACHT 214", postalCode: "1016 BS", city: "AMSTERDAM" }],
    ["BE", "Rue de Rollebeek 12\n1000 Bruxelles", { line1: "Rue de Rollebeek 12", postalCode: "1000", city: "Bruxelles" }],
    ["FR", "LIEU DIT LES GRANDS PRES\nZONE ARTISANALE\n01800 MEXIMIEUX", {
      line1: "LIEU DIT LES GRANDS PRES, ZONE ARTISANALE",
      postalCode: "01800",
      city: "MEXIMIEUX",
    }],
    ["PT", "AVENIDA DA LIBERDADE 100\nLISBOA\n1250-146 LISBOA", {
      line1: "AVENIDA DA LIBERDADE 100",
      postalCode: "1250-146",
      city: "LISBOA",
    }],
    ["PL", "UL. MARSZAŁKOWSKA 1, 00-001 WARSZAWA", { line1: "UL. MARSZAŁKOWSKA 1", postalCode: "00-001", city: "WARSZAWA" }],
    ["SE", "STORGATAN 1\n111 22 STOCKHOLM", { line1: "STORGATAN 1", postalCode: "111 22", city: "STOCKHOLM" }],
    ["IE", "1 GRAND CANAL STREET\nDUBLIN\nD04 Y8V6", { line1: "1 GRAND CANAL STREET", postalCode: "D04 Y8V6", city: "DUBLIN" }],
    ["LV", "ELIZABETES IELA 1, RĪGA, LV-1010", { line1: "ELIZABETES IELA 1", postalCode: "LV-1010", city: "RĪGA" }],
    ["MT", "15, TRIQ IL-KBIRA, MOSTA MST 1234", { line1: "15, TRIQ IL-KBIRA", postalCode: "MST 1234", city: "MOSTA" }],
  ];
  for (const [country, raw, expected] of cases) {
    test(country, () => {
      expect(parseViesAddress(raw, country)).toEqual(expected);
    });
  }

  test("without a postal code it can find, the whole address goes into the street line", () => {
    expect(parseViesAddress("1 GRAND CANAL STREET\nDUBLIN 4", "IE")).toEqual({
      line1: "1 GRAND CANAL STREET, DUBLIN 4",
      postalCode: "",
      city: "",
    });
  });

  test("no address: nothing to fill", () => {
    expect(parseViesAddress("---", "DE")).toBeNull();
    expect(parseViesAddress("", "NL")).toBeNull();
    expect(parseViesAddress(null, "NL")).toBeNull();
  });
});
