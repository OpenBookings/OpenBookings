import { describe, expect, test } from "bun:test";
import { HOST_AGREEMENT_DOC_ID, HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import { MIN_HOTEL_ROOMS } from "@openbookings/authz/host-onboarding";
import { deriveProgress, firstOpenStep, stepReachable, type OnboardingProgress } from "./progress";
import type { OnboardingStepData } from "./step-data";

const company = {
  legalName: "De Gouden Leeuw Hotels B.V.",
  vatNumber: "NL859371246B01",
  registrationNumber: "71920384",
  tin: "123456782",
  registeredAddress: { line1: "Herengracht 214", postalCode: "1016 BS", city: "Amsterdam", countryCode: "NL" },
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
const accepted = {
  signedAt: "2026-12-01T10:00:00.000Z",
  signerIp: "203.0.113.7",
  docId: HOST_AGREEMENT_DOC_ID,
  version: HOST_AGREEMENT_VERSION,
  documentUrl: "/legal/host-agreement/v/x",
};
const oldLegal = {
  legalCompanyName: "Old BV",
  fullName: "Old Name",
  roleTitle: "Owner",
  vatNumber: "NL123456789B01",
  cocNumber: "12345678",
};
const oldText = { displayName: "Villa", tagline: "Quiet", description: "Nice", houseRulesText: "" };
const oldLocation = { streetAddress: "1 Main St", city: "Amsterdam", country: "Netherlands", postalCode: "1011AB", coordinates: [4.9, 52.37] as [number, number] };
const OLD_STEPS = ["core-info-location", "core-info-text", "legal-n-boring"];

const agreements = {
  current: { docId: HOST_AGREEMENT_DOC_ID, version: HOST_AGREEMENT_VERSION, documentUrl: "x", contentHash: null },
  upcoming: null,
};
const progress = (stepData: OnboardingStepData, completedSteps: string[] = [], extra = {}) =>
  deriveProgress({ stepData, completedSteps, agreements, ...extra });

describe("deriveProgress", () => {
  test("an empty wizard has everything open", () => {
    expect(progress({})).toEqual({ company: "open", hotel: "open", agreement: "open", payments: "none" });
  });

  test("a finished step needs valid data and the host's Continue", () => {
    expect(progress({ company }).company).toBe("open");
    expect(progress({ company }, ["company"]).company).toBe("complete");
    expect(progress({ company: { ...company, tin: "" } }, ["company"]).company).toBe("open");
    expect(progress({ hotel }, ["hotel"]).hotel).toBe("complete");
  });

  test("a VAT number VIES called invalid keeps the company step open", () => {
    const vies = { vatNumber: company.vatNumber, valid: false, requestId: null, checkedAt: "2026-12-01T00:00:00Z" };
    expect(progress({ company: { ...company, vies } }, ["company"]).company).toBe("open");
    // An answer about another number says nothing about this one.
    expect(progress({ company: { ...company, vies: { ...vies, vatNumber: "NL000" } } }, ["company"]).company).toBe(
      "complete",
    );
  });

  test("a hotel below the room minimum is its own state, whatever else is filled in", () => {
    expect(progress({ hotel: { ...hotel, rooms: MIN_HOTEL_ROOMS - 1 } }, ["hotel"]).hotel).toBe("below-minimum");
    expect(progress({ hotel: { rooms: 3 } }).hotel).toBe("below-minimum");
    expect(progress({ hotel: { ...hotel, rooms: MIN_HOTEL_ROOMS } }, ["hotel"]).hotel).toBe("complete");
  });

  test("the agreement: accepted, awaiting someone else, or open", () => {
    expect(progress({ "legal-n-boring": { hostAgreement: accepted } }).agreement).toBe("accepted");
    expect(progress({}, [], { signRequestOpen: true }).agreement).toBe("awaiting-signer");
    // An older version is accepted again.
    expect(progress({ "legal-n-boring": { hostAgreement: { ...accepted, docId: "host-agreement@1.0" } } }).agreement).toBe(
      "open",
    );
  });

  test("payments: no account, started, or details submitted to Stripe", () => {
    expect(progress({ stripe_account_id: "acct_1" }).payments).toBe("started");
    expect(progress({ stripe_account_id: "acct_1" }, [], { detailsSubmitted: false }).payments).toBe("started");
    expect(progress({ stripe_account_id: "acct_1" }, [], { detailsSubmitted: true }).payments).toBe("submitted");
  });
});

describe("firstOpenStep: every shape of the old wizard lands on a step", () => {
  const cases: [string, OnboardingStepData, string[], string][] = [
    ["a new row", {}, [], "company"],
    ["old row with only the property text", { "core-info-text": oldText }, ["core-info-text"], "company"],
    [
      "old row with every old step and the current agreement, but no RSIN",
      { "core-info-text": oldText, "core-info-location": oldLocation, "legal-n-boring": { ...oldLegal, hostAgreement: accepted } },
      OLD_STEPS,
      "company",
    ],
    [
      "old row with a Stripe account and no RSIN",
      { "legal-n-boring": { ...oldLegal, hostAgreement: accepted }, stripe_account_id: "acct_1" },
      OLD_STEPS,
      "company",
    ],
    ["company done", { company }, ["company"], "hotel"],
    ["company done, the old address prefilled", { company, "core-info-location": oldLocation }, ["company"], "hotel"],
    ["below the room minimum", { company, hotel: { ...hotel, rooms: 5 } }, ["company"], "hotel"],
    ["company and hotel done", { company, hotel }, ["company", "hotel"], "agreement"],
    [
      "everything done, with a Stripe account",
      { company, hotel, "legal-n-boring": { ...oldLegal, hostAgreement: accepted }, stripe_account_id: "acct_1" },
      [...OLD_STEPS, "company", "hotel"],
      "payments",
    ],
  ];
  for (const [name, stepData, completed, step] of cases) {
    test(name, () => {
      expect(firstOpenStep(progress(stepData, completed))).toBe(step as never);
    });
  }

  test("waiting for someone else to sign does not hold up payments", () => {
    expect(firstOpenStep(progress({ company, hotel }, ["company", "hotel"], { signRequestOpen: true }))).toBe("payments");
  });
});

describe("stepReachable", () => {
  const p = (over: Partial<OnboardingProgress>): OnboardingProgress => ({
    company: "open",
    hotel: "open",
    agreement: "open",
    payments: "none",
    ...over,
  });

  test("company is always reachable", () => {
    expect(stepReachable(p({}), "company")).toBe(true);
  });

  test("hotel needs the company", () => {
    expect(stepReachable(p({}), "hotel")).toBe(false);
    expect(stepReachable(p({ company: "complete" }), "hotel")).toBe(true);
  });

  test("agreement and payments need company and hotel; payments does not wait for the agreement", () => {
    for (const step of ["agreement", "payments"] as const) {
      expect(stepReachable(p({ company: "complete" }), step)).toBe(false);
      expect(stepReachable(p({ company: "complete", hotel: "below-minimum" }), step)).toBe(false);
      expect(stepReachable(p({ company: "complete", hotel: "complete" }), step)).toBe(true);
    }
  });
});
