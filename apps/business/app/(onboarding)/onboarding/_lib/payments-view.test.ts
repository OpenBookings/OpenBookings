import { describe, expect, test } from "bun:test";
import type { StripeAccountSummary } from "@/lib/stripe-readiness";
import type { OnboardingProgress } from "./progress";
import { completionErrorMessage, paymentsView } from "./payments-view";

const progress = (agreement: OnboardingProgress["agreement"]): OnboardingProgress => ({
  company: "complete",
  hotel: "complete",
  agreement,
  payments: "none",
});

const account = (patch: Partial<StripeAccountSummary> = {}): StripeAccountSummary => ({
  accountId: "acct_1",
  currentlyDue: [],
  eventuallyDue: [],
  chargesEnabled: false,
  payoutsEnabled: false,
  detailsSubmitted: false,
  ...patch,
});

describe("the payments step's state", () => {
  test("no Stripe account yet: connect", () => {
    expect(paymentsView({ progress: progress("open"), stripe: null, onboardingCompleted: false })).toEqual({
      kind: "connect",
      poll: false,
    });
  });

  test("an account Stripe still needs details for: resume, and watch for the details", () => {
    const view = paymentsView({ progress: progress("accepted"), stripe: account({ currentlyDue: ["individual.dob"] }), onboardingCompleted: false });
    expect(view).toEqual({ kind: "resume", poll: true });
  });

  test("details submitted and the agreement accepted: finish (Stripe's review doesn't block, decision 19)", () => {
    const view = paymentsView({ progress: progress("accepted"), stripe: account({ detailsSubmitted: true }), onboardingCompleted: false });
    expect(view).toEqual({ kind: "finishing", poll: false });
  });

  test("details submitted while someone else is asked to sign: wait for them", () => {
    const view = paymentsView({
      progress: progress("awaiting-signer"),
      stripe: account({ detailsSubmitted: true }),
      onboardingCompleted: false,
    });
    expect(view).toEqual({ kind: "waiting-signer", poll: true });
  });

  test("details submitted but nobody accepted or was asked: back to the agreement", () => {
    const view = paymentsView({ progress: progress("open"), stripe: account({ detailsSubmitted: true }), onboardingCompleted: false });
    expect(view).toEqual({ kind: "agreement-needed", poll: false });
  });

  test("onboarding already complete: the dashboard", () => {
    expect(paymentsView({ progress: progress("accepted"), stripe: account(), onboardingCompleted: true }).kind).toBe("done");
  });
});

describe("when finishing is refused", () => {
  test("a Stripe account that is someone else's: email support", () => {
    expect(completionErrorMessage("account-taken")).toContain("Email support");
    expect(completionErrorMessage("wrong-owner")).toContain("Email support");
  });

  test("anything else: try again", () => {
    expect(completionErrorMessage("payments")).toBe("We couldn't finish setting up your account. Try again in a moment.");
  });
});

describe("the payments step's state is stable across renders", () => {
  test("the same answer twice is the same object, so an effect keyed on it doesn't run again", () => {
    // Each SWR revalidation and each re-render (an error message, say) builds
    // a new status; the completion effect must not see a new view each time.
    const finishing = () =>
      paymentsView({ progress: progress("accepted"), stripe: account({ detailsSubmitted: true }), onboardingCompleted: false });
    expect(finishing()).toBe(finishing());
    const waiting = () =>
      paymentsView({ progress: progress("awaiting-signer"), stripe: account({ detailsSubmitted: true }), onboardingCompleted: false });
    expect(waiting()).toBe(waiting());
  });
});
