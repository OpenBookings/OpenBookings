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
  kvkNumber: "",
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
      kvkNumber: null,
      tin: "123456782",
    });
  });

  test("the tax number is required: the RSIN for a Dutch company, checked by the elfproef", () => {
    const issue = (patch: object) =>
      billingDetailsSchema.safeParse({ ...valid, ...patch }).error?.issues.find((i) => i.path[0] === "tin")?.message;
    expect(issue({ tin: "" })).toBe("Tax identification number is required");
    expect(issue({ tin: "123456789" })).toBe("Enter the RSIN: 9 digits, as on your KvK extract");
    expect(issue({ tin: "123456782" })).toBeUndefined();
  });

  test("elsewhere in the EU any single-line tax number will do", () => {
    const r = billingDetailsSchema.safeParse({ ...valid, countryCode: "BE", vatId: "BE0123456789", tin: " 0123.456.789 " });
    expect(r.success).toBe(true);
    expect(r.data?.tin).toBe("0123.456.789");
    expect(billingDetailsSchema.safeParse({ ...valid, countryCode: "BE", vatId: "BE0123456789", tin: "a\nb" }).success).toBe(false);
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
    expect(billingDetailsSchema.safeParse({ ...valid, countryCode: "GR", vatId: "EL123456789" }).success).toBe(true);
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
  test("writes org_profile.tin for the organisation, creating the row if there is none", async () => {
    const sink: unknown[][] = [];
    const texts: string[] = [];
    const db = { query: async (t: string, v?: unknown[]) => (texts.push(t), sink.push(v ?? []), { rows: [] }) };
    await storeCompanyTin(db, "org-1", "123456782", "Hotel BV");
    expect(sink).toEqual([["org-1", "123456782", "Hotel BV"]]);
    expect(texts[0]).toContain("INSERT INTO org_profile");
    expect(texts[0]).toContain("ON CONFLICT (organization_id) DO UPDATE SET tin = EXCLUDED.tin");
  });
});
