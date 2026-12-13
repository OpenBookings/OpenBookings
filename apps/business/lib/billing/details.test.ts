import { describe, expect, test } from "bun:test";
import { ViesUnavailableError } from "@openbookings/billing/vies";
import type { BillingProfile } from "@openbookings/billing/profiles";
import { billingDetailsSchema, runVatCheck, storeCompanyTin, viesRequester } from "./details";

const valid = {
  legalName: "Hotel BV",
  addressLine1: "1 Canal Street",
  addressLine2: "",
  postalCode: "1011 AA",
  city: "Amsterdam",
  countryCode: "nl",
  vatId: "nl 1234.56.789 b01",
  kvkNumber: "7192 0384",
  tin: "1234 56 782",
  billingEmail: "billing@hotel.test",
};

describe("billing details schema", () => {
  test("accepts a complete form and tidies it", () => {
    const r = billingDetailsSchema.safeParse(valid);
    expect(r.success).toBe(true);
    expect(r.data).toMatchObject({
      countryCode: "NL",
      vatId: "NL123456789B01",
      addressLine2: null,
      kvkNumber: "71920384",
      registrationCourt: null,
      tin: "123456782",
      tinCountry: "NL",
    });
  });

  test("the tax number is required and checked by the country's rules: the RSIN for a Dutch company", () => {
    const issue = (patch: object) =>
      billingDetailsSchema.safeParse({ ...valid, ...patch }).error?.issues.find((i) => i.path[0] === "tin")?.message;
    expect(issue({ tin: "" })).toBe("RSIN is required");
    expect(issue({ tin: "123456789" })).toBe("This number doesn't add up. Check it against your KvK extract.");
    expect(issue({ tin: "12345678" })).toBe("Enter the 9-digit RSIN");
    expect(issue({ tin: "123456782" })).toBeUndefined();
  });

  test("the registration number is required and checked by the country's rules: the KvK number", () => {
    const issue = (patch: object) =>
      billingDetailsSchema.safeParse({ ...valid, ...patch }).error?.issues.find((i) => i.path[0] === "kvkNumber")?.message;
    expect(issue({ kvkNumber: "" })).toBe("KvK number is required");
    expect(issue({ kvkNumber: "1234" })).toBe("Enter the 8-digit KvK number");
    expect(issue({ kvkNumber: "a\nb" })).toBe("Registration number must be a single line");
    expect(issue({})).toBeUndefined();
  });

  test("where the VAT number holds the registration number, it is taken from there, never from the form", () => {
    const r = billingDetailsSchema.safeParse({ ...valid, countryCode: "BE", vatId: "BE0123456789", kvkNumber: "999", tin: "" });
    expect(r.success).toBe(true);
    expect(r.data?.kvkNumber).toBe("0123456789");
    const fr = billingDetailsSchema.safeParse({ ...valid, countryCode: "FR", vatId: "FR40303265045", kvkNumber: "", tin: "" });
    expect(fr.data?.kvkNumber).toBe("303265045");
  });

  test("where the registration number is the tax number (Estonia), it is the TIN", () => {
    const r = billingDetailsSchema.safeParse({ ...valid, countryCode: "EE", vatId: "EE100931558", kvkNumber: "", tin: "10093155" });
    expect(r.error?.issues).toBeUndefined();
    expect(r.data?.kvkNumber).toBe(r.data?.tin);
  });

  test("Germany: the register court is required, and kept with the number", () => {
    const de = { ...valid, countryCode: "DE", vatId: "DE123456788", kvkNumber: "HRB 245871", tin: "DE123456788-00001" };
    const issue = (patch: object) =>
      billingDetailsSchema.safeParse({ ...de, ...patch }).error?.issues.find((i) => i.path[0] === "registrationCourt")?.message;
    expect(issue({ registrationCourt: "" })).toBe("Register court is required");
    expect(issue({ registrationCourt: "Amtsgericht\nMünchen" })).toBe("The court must be a single line");
    expect(billingDetailsSchema.safeParse({ ...de, registrationCourt: " Amtsgericht München " }).data?.registrationCourt).toBe(
      "Amtsgericht München",
    );
  });

  test("away from Germany the court is cleared, whatever the form sends", () => {
    const r = billingDetailsSchema.safeParse({ ...valid, registrationCourt: "Amtsgericht München" });
    expect(r.success).toBe(true);
    expect(r.data?.registrationCourt).toBeNull();
  });

  test("where the VAT number holds the tax number, it is taken from there", () => {
    const r = billingDetailsSchema.safeParse({ ...valid, countryCode: "BE", vatId: "BE0123456789", tin: "" });
    expect(r.success).toBe(true);
    expect(r.data?.tin).toBe("0123456789");
    expect(r.data?.tinCountry).toBe("BE");
    expect(billingDetailsSchema.safeParse({ ...valid, countryCode: "BE", vatId: "BE0123456789", tin: "a\nb" }).success).toBe(false);
  });

  test("the VAT number has the country's shape, whatever the tax number", () => {
    const issue = (patch: object) =>
      billingDetailsSchema.safeParse({ ...valid, ...patch }).error?.issues.find((i) => i.path[0] === "vatId")?.message;
    // The Netherlands: the TIN is typed, the VAT number still checked.
    expect(issue({ vatId: "NL12345678B01" })).toBe("Check the VAT number. It looks like NL859371244B01");
    expect(issue({ vatId: "BE12345", countryCode: "BE" })).toBe("Check the VAT number. It looks like BE0123456749");
    expect(issue({})).toBeUndefined();
  });

  test("an Irish VAT number of the old shape, with + or *, saves as it does in onboarding", () => {
    const r = billingDetailsSchema.safeParse({ ...valid, countryCode: "IE", vatId: "IE8+79739I", kvkNumber: "123456", tin: "8D79739I" });
    expect(r.success).toBe(true);
    expect(r.data?.vatId).toBe("IE8+79739I");
  });

  test("Germany: a W-IdNr. or Steuernummer, checked for format", () => {
    const de = { ...valid, countryCode: "DE", vatId: "DE123456788", kvkNumber: "HRB 245871", registrationCourt: "Amtsgericht München" };
    expect(billingDetailsSchema.safeParse({ ...de, tin: "DE123456788-00001" }).data?.tin).toBe("DE123456788-00001");
    expect(billingDetailsSchema.safeParse({ ...de, tin: "12345" }).success).toBe(false);
  });

  test("a tax number from another country is taken as given", () => {
    const r = billingDetailsSchema.safeParse({ ...valid, tin: "DE 12/345/67890", tinCountry: "de" });
    expect(r.success).toBe(true);
    expect(r.data).toMatchObject({ tin: "DE 12/345/67890", tinCountry: "DE" });
  });

  test("text fields must be a single line", () => {
    for (const patch of [{ legalName: "Line\nHost" }, { city: "A\r\nB" }, { addressLine2: "x\u2028y" }]) {
      const r = billingDetailsSchema.safeParse({ ...valid, ...patch });
      expect(r.success).toBe(false);
      expect(JSON.stringify(r.error?.issues)).toContain("single line");
    }
    expect(billingDetailsSchema.safeParse({ ...valid, legalName: "H".repeat(200) }).success).toBe(true);
  });

  test("country must be an EU member state", () => {
    expect(billingDetailsSchema.safeParse({ ...valid, countryCode: "US", vatId: "US123456789" }).success).toBe(false);
    expect(billingDetailsSchema.safeParse({ ...valid, countryCode: "GB", vatId: "GB123456789" }).success).toBe(false);
    expect(billingDetailsSchema.safeParse({ ...valid, countryCode: "BE", vatId: "BE0123456789" }).success).toBe(true);
  });

  test("VAT number and billing email are required", () => {
    expect(billingDetailsSchema.safeParse({ ...valid, vatId: "" }).success).toBe(false);
    expect(billingDetailsSchema.safeParse({ ...valid, billingEmail: "" }).success).toBe(false);
    expect(billingDetailsSchema.safeParse({ ...valid, billingEmail: "nope" }).success).toBe(false);
  });

  test("the VAT prefix must match the country, Greece being EL", () => {
    expect(billingDetailsSchema.safeParse({ ...valid, vatId: "BE0123456789" }).success).toBe(false);
    expect(billingDetailsSchema.safeParse({ ...valid, countryCode: "GR", vatId: "EL123456789", kvkNumber: "123456789000" }).success).toBe(true);
  });
});

const profile = (countryCode: string): BillingProfile =>
  ({ organizationId: "org", countryCode, vatId: `${countryCode}0123456789` }) as BillingProfile;
const requester = { countryCode: "NL", vatNumber: "123456789B01" } as const;
const fakeDb = (sink: unknown[][] = []) => ({ query: async (_t: string, v?: unknown[]) => (sink.push(v ?? []), { rows: [] }) });

describe("VAT number check", () => {
  test("Dutch hosts are not checked", async () => {
    const check = async () => {
      throw new Error("must not be called");
    };
    expect(await runVatCheck(fakeDb(), profile("NL"), { check, requester })).toBe("not_needed");
  });

  test("without a requester VAT number no check is made", async () => {
    expect(await runVatCheck(fakeDb(), profile("BE"), { requester: null })).toBe("not_configured");
  });

  test("VIES down leaves the number unverified and stores nothing", async () => {
    const sink: unknown[][] = [];
    const check = async () => {
      throw new ViesUnavailableError();
    };
    expect(await runVatCheck(fakeDb(sink), profile("BE"), { check, requester })).toBe("unavailable");
    expect(sink).toEqual([]);
  });

  test("an answer is stored", async () => {
    const sink: unknown[][] = [];
    const checkedAt = new Date();
    const ok = async () => ({ valid: true, requestId: "r1", checkedAt });
    expect(await runVatCheck(fakeDb(sink), profile("BE"), { check: ok, requester })).toBe("verified");
    expect(sink).toEqual([["org", true, "r1", checkedAt]]);
    const no = async () => ({ valid: false, requestId: null, checkedAt });
    expect(await runVatCheck(fakeDb(), profile("BE"), { check: no, requester })).toBe("invalid");
  });

  test("the requester is read from VIES_REQUESTER_VAT", () => {
    expect(viesRequester({ VIES_REQUESTER_VAT: "NL 1234.56.789 B01" })).toEqual({ countryCode: "NL", vatNumber: "123456789B01" });
    expect(viesRequester({})).toBeNull();
    expect(viesRequester({ VIES_REQUESTER_VAT: "BE0123456789" })).toBeNull();
  });
});

describe("storeCompanyTin", () => {
  test("writes org_profile.tin and its country for the organisation, creating the row if there is none", async () => {
    const sink: unknown[][] = [];
    const texts: string[] = [];
    const db = { query: async (t: string, v?: unknown[]) => (texts.push(t), sink.push(v ?? []), { rows: [] }) };
    await storeCompanyTin(db, "org-1", "123456782", "Hotel BV", "NL");
    expect(sink).toEqual([["org-1", "123456782", "Hotel BV", "NL"]]);
    expect(texts[0]).toContain("INSERT INTO org_profile");
    expect(texts[0]).toContain("ON CONFLICT (organization_id) DO UPDATE SET tin = EXCLUDED.tin, tin_country = EXCLUDED.tin_country");
  });
});
