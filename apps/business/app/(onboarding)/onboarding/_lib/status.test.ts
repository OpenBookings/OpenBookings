import { describe, expect, test } from "bun:test";
import { HOST_AGREEMENT_DOC_ID } from "@openbookings/authz/host-agreement";
import { resolveOnboardingRedirect, stepRedirect, summariseStripeAccount, type OnboardingRow } from "./status";

const company = {
  legalName: "Acme Hotels BV",
  vatNumber: "NL859371246B01",
  registrationNumber: "71920384",
  tin: "123456782",
  registeredAddress: { line1: "Herengracht 214", postalCode: "1016 BS", city: "Amsterdam", countryCode: "NL" },
  fullName: "Jane",
  roleTitle: "Director",
};
const hotel = {
  name: "Hotel",
  rooms: 40,
  phone: "+31 20 123 4567",
  address: { streetAddress: "Herengracht 214", city: "Amsterdam", postalCode: "1016 BS", country: "NL" },
  coordinates: null,
};

const row = (over: Partial<OnboardingRow> = {}): OnboardingRow => ({
  completed_steps: ["company", "hotel"],
  stripe_account_id: "acct_1",
  step_data: { company, hotel, stripe_account_id: "acct_1" },
  signRequestOpen: false,
  wizardFinished: false,
  hasCompletedOrg: false,
  ...over,
});

describe("resolveOnboardingRedirect", () => {
  test("a host whose wizard finished goes to the dashboard", () => {
    expect(resolveOnboardingRedirect(row({ wizardFinished: true, hasCompletedOrg: true }))).toBe("/dashboard");
  });

  test("a host whose wizard finished but who belongs to no completed organisation has no access", () => {
    expect(resolveOnboardingRedirect(row({ wizardFinished: true, hasCompletedOrg: false }))).toBe("no-access");
  });

  test("no wizard row yet: the welcome screen", () => {
    expect(resolveOnboardingRedirect(null)).toBe("/onboarding/welcome");
  });

  test("a member of another organisation running the wizard still gets step routing", () => {
    expect(resolveOnboardingRedirect(row({ completed_steps: [], step_data: {}, hasCompletedOrg: true }))).toBe(
      "/onboarding/company",
    );
  });

  test("company and hotel done: the agreement", () => {
    expect(resolveOnboardingRedirect(row())).toBe("/onboarding/agreement");
  });

  test("agreement accepted or awaiting someone else: payments", () => {
    const signed = { signedAt: "x", signerIp: "x", docId: HOST_AGREEMENT_DOC_ID };
    expect(
      resolveOnboardingRedirect(row({ step_data: { company, hotel, "legal-n-boring": { hostAgreement: signed } } })),
    ).toBe("/onboarding/payments");
    expect(resolveOnboardingRedirect(row({ signRequestOpen: true }))).toBe("/onboarding/payments");
  });
});

describe("stepRedirect", () => {
  test("earlier steps stay open; later ones send the host to where they resume", () => {
    const companyOnly = row({ completed_steps: ["company"], step_data: { company } });
    expect(stepRedirect(companyOnly, "company")).toBeNull();
    expect(stepRedirect(companyOnly, "hotel")).toBeNull();
    expect(stepRedirect(companyOnly, "agreement")).toBe("/onboarding/hotel");
    expect(stepRedirect(companyOnly, "payments")).toBe("/onboarding/hotel");
  });

  test("payments is open while the agreement waits for a signer", () => {
    expect(stepRedirect(row({ signRequestOpen: true }), "payments")).toBeNull();
  });

  test("no row or a finished wizard goes where /onboarding would", () => {
    expect(stepRedirect(null, "company")).toBe("/onboarding/welcome");
    expect(stepRedirect(row({ wizardFinished: true, hasCompletedOrg: true }), "payments")).toBe("/dashboard");
  });
});

describe("summariseStripeAccount", () => {
  test("maps a Stripe account to the readiness shape, treating missing fields as not ready", () => {
    expect(summariseStripeAccount({ id: "acct_1" } as never)).toEqual({
      accountId: "acct_1",
      currentlyDue: [],
      eventuallyDue: [],
      chargesEnabled: false,
      payoutsEnabled: false,
      detailsSubmitted: false,
    });
  });

  test("details submitted is Stripe's details_submitted", () => {
    expect(summariseStripeAccount({ id: "acct_1", details_submitted: true } as never).detailsSubmitted).toBe(true);
  });
});
