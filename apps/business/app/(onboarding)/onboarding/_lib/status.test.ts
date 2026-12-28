import { describe, expect, test } from "bun:test";
import { AGREEMENT } from "@/lib/onboarding/example-agreement";
import {
  resolveOnboardingRedirect,
  stepRedirect,
  summariseStripeAccount,
  type OnboardingContext,
  type OnboardingRow,
} from "./status";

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
  agreement: AGREEMENT,
  ...over,
});
const ctx = (r: OnboardingRow | null, over: Partial<OnboardingContext> = {}): OnboardingContext => ({
  row: r,
  hasCompletedOrg: false,
  formerOwner: false,
  ...over,
});

describe("resolveOnboardingRedirect", () => {
  test("no wizard row and a completed organisation: the dashboard (completion deletes the row)", () => {
    expect(resolveOnboardingRedirect(ctx(null, { hasCompletedOrg: true }))).toBe("/dashboard");
  });

  test("no wizard row, removed from the organisation they set up: no access", () => {
    expect(resolveOnboardingRedirect(ctx(null, { formerOwner: true }))).toBe("no-access");
  });

  test("a removed owner who is a member of another completed organisation goes there", () => {
    expect(resolveOnboardingRedirect(ctx(null, { formerOwner: true, hasCompletedOrg: true }))).toBe("/dashboard");
  });

  test("a removed owner who starts a new wizard gets step routing", () => {
    expect(resolveOnboardingRedirect(ctx(row({ completed_steps: [], step_data: {} }), { formerOwner: true }))).toBe(
      "/onboarding/company",
    );
  });

  test("no wizard row and nothing else: the welcome screen", () => {
    expect(resolveOnboardingRedirect(ctx(null))).toBe("/onboarding/welcome");
  });

  test("a row of a wizard finished before rows were deleted: dashboard, or no access when removed", () => {
    expect(resolveOnboardingRedirect(ctx(row({ wizardFinished: true }), { hasCompletedOrg: true }))).toBe("/dashboard");
    expect(resolveOnboardingRedirect(ctx(row({ wizardFinished: true })))).toBe("no-access");
  });

  test("a member of another organisation running the wizard still gets step routing", () => {
    expect(
      resolveOnboardingRedirect(ctx(row({ completed_steps: [], step_data: {} }), { hasCompletedOrg: true })),
    ).toBe("/onboarding/company");
  });

  test("company and hotel done: the agreement", () => {
    expect(resolveOnboardingRedirect(ctx(row()))).toBe("/onboarding/agreement");
  });

  test("agreement accepted or awaiting someone else: payments", () => {
    const signed = { signedAt: "x", signerIp: "x", docId: AGREEMENT.docId };
    expect(
      resolveOnboardingRedirect(ctx(row({ step_data: { company, hotel, "legal-n-boring": { hostAgreement: signed } } }))),
    ).toBe("/onboarding/payments");
    expect(resolveOnboardingRedirect(ctx(row({ signRequestOpen: true })))).toBe("/onboarding/payments");
  });
});

describe("when the legal site can't be reached", () => {
  test("a host who already accepted goes on to payments", () => {
    const signed = { signedAt: "x", signerIp: "x", docId: AGREEMENT.docId };
    const step_data = { company, hotel, "legal-n-boring": { hostAgreement: signed } };
    expect(resolveOnboardingRedirect(ctx(row({ step_data, agreement: null })))).toBe("/onboarding/payments");
  });
});

describe("stepRedirect", () => {
  test("earlier steps stay open; later ones send the host to where they resume", () => {
    const companyOnly = ctx(row({ completed_steps: ["company"], step_data: { company } }));
    expect(stepRedirect(companyOnly, "company")).toBeNull();
    expect(stepRedirect(companyOnly, "hotel")).toBeNull();
    expect(stepRedirect(companyOnly, "agreement")).toBe("/onboarding/hotel");
    expect(stepRedirect(companyOnly, "payments")).toBe("/onboarding/hotel");
  });

  test("payments is open while the agreement waits for a signer", () => {
    expect(stepRedirect(ctx(row({ signRequestOpen: true })), "payments")).toBeNull();
  });

  test("no row goes where /onboarding would", () => {
    expect(stepRedirect(ctx(null), "company")).toBe("/onboarding/welcome");
    expect(stepRedirect(ctx(null, { hasCompletedOrg: true }), "payments")).toBe("/dashboard");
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
