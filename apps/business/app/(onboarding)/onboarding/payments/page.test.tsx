import { beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { mockModules } from "@/lib/mock-modules";
import type { OnboardingStatus } from "../_lib/status";

let status: OnboardingStatus | null = null;

await mockModules(import.meta.dir, {
  "next/navigation": () => ({
    redirect: (to: string) => {
      throw new Error(`redirect ${to}`);
    },
    useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  }),
  "@/lib/auth": () => ({ getServerSession: async () => ({ user: { id: "u-1" } }) }),
  "@/lib/onboarding/sign-requests": () => ({
    openSignRequest: async () => ({ signerName: "Piet Bakker", signerRole: "Director", signerEmail: "p@example.com" }),
  }),
  "@/lib/onboarding/sign-request-deps": () => ({ signRequestDeps: () => ({}) }),
  "../_lib/status": () => ({
    getOnboardingContext: async () => ({
      row: { completed_steps: ["company", "hotel"], stripe_account_id: null, step_data: {}, signRequestOpen: false, wizardFinished: false },
      hasCompletedOrg: false,
      formerOwner: false,
    }),
    stepRedirect: () => null,
    rowProgress: () => ({ company: "complete", hotel: "complete", agreement: "accepted", payments: "none" }),
    getOnboardingStatus: async () => {
      if (!status) throw new Error("Stripe is down");
      return status;
    },
  }),
  "../actions": () => ({
    completeOnboarding: async () => ({ ok: true }),
    provisionStripeAccount: async () => "acct_1",
  }),
}, ["@/lib/auth"]);

const { default: PaymentsPage } = await import("./page");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

const account = (detailsSubmitted: boolean) => ({
  accountId: "acct_1",
  currentlyDue: detailsSubmitted ? [] : ["external_account"],
  eventuallyDue: [],
  chargesEnabled: false,
  payoutsEnabled: false,
  detailsSubmitted,
});
const progress = (agreement: "accepted" | "awaiting-signer" | "open") =>
  ({ company: "complete", hotel: "complete", agreement, payments: "none" }) as const;

beforeEach(() => {
  status = { progress: progress("accepted"), stripe: null, onboardingCompleted: false };
});

describe("the payments step", () => {
  test("no account yet: the promises, Connect Stripe, and the example payout", async () => {
    const shown = text(renderToStaticMarkup(await PaymentsPage()));
    for (const line of [
      "Get paid directly",
      "Guests pay into your own Stripe account.",
      "You're the seller, guests pay you",
      "Payouts on your own schedule",
      "We never hold your money",
      "Connect Stripe",
      "New to Stripe? About 10 minutes.",
      "Guest pays €360.00",
      "You receive €338.15",
      "Back",
    ]) {
      expect(shown).toContain(line);
    }
  });

  test("Stripe still needs details: continue with Stripe", async () => {
    status = { progress: progress("accepted"), stripe: account(false), onboardingCompleted: false };
    const shown = text(renderToStaticMarkup(await PaymentsPage()));
    expect(shown).toContain("Stripe still needs a few details from you.");
    expect(shown).toContain("Continue with Stripe");
  });

  test("details submitted and the agreement accepted: finishing", async () => {
    status = { progress: progress("accepted"), stripe: account(true), onboardingCompleted: false };
    expect(text(renderToStaticMarkup(await PaymentsPage()))).toContain("Setting up your dashboard");
  });

  test("details submitted, waiting for the signer", async () => {
    status = { progress: progress("awaiting-signer"), stripe: account(true), onboardingCompleted: false };
    expect(text(renderToStaticMarkup(await PaymentsPage()))).toContain(
      "Stripe has your details. You're done once Piet Bakker accepts the Host Agreement",
    );
  });

  test("details submitted, nobody accepted: back to the agreement", async () => {
    status = { progress: progress("open"), stripe: account(true), onboardingCompleted: false };
    const html = renderToStaticMarkup(await PaymentsPage());
    expect(text(html)).toContain("Accept the Host Agreement to finish.");
    expect(html).toContain('href="/onboarding/agreement"');
  });

  test("Stripe not answering: a loader while the browser asks again", async () => {
    status = null;
    expect(renderToStaticMarkup(await PaymentsPage())).toContain("Asking Stripe");
  });

  test("onboarding complete: the dashboard", async () => {
    status = { progress: progress("accepted"), stripe: account(true), onboardingCompleted: true };
    await expect(PaymentsPage()).rejects.toThrow("redirect /dashboard");
  });
});
