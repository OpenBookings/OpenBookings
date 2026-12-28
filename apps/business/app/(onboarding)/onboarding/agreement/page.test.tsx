import { beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { mockModules } from "@/lib/mock-modules";
import { AGREEMENT } from "@/lib/onboarding/example-agreement";
import type { InForce } from "@openbookings/site-config/legal";
import type { OnboardingStepData } from "../_lib/step-data";

let stepData: OnboardingStepData = {};
let openRequest: unknown = null;
let agreement: InForce | null = AGREEMENT;

await mockModules(import.meta.dir, {
  "next/navigation": () => ({
    redirect: (to: string) => {
      throw new Error(`redirect ${to}`);
    },
    useRouter: () => ({ push: () => {}, refresh: () => {} }),
  }),
  "@/lib/auth": () => ({ getServerSession: async () => ({ user: { id: "u-1" } }) }),
  "@/lib/onboarding/sign-requests": () => ({ openSignRequest: async () => openRequest }),
  "@/lib/onboarding/sign-request-deps": () => ({ signRequestDeps: () => ({}) }),
  "../_lib/status": () => ({
    getOnboardingContext: async () => ({
      row: { completed_steps: ["company", "hotel"], stripe_account_id: null, step_data: stepData, signRequestOpen: false, wizardFinished: false, agreement },
      hasCompletedOrg: false,
      formerOwner: false,
    }),
    stepRedirect: () => null,
    rowProgress: () => ({ company: "complete", hotel: "complete", agreement: "open", payments: "none" }),
  }),
  "../actions": () => ({
    signHostAgreement: async () => ({ ok: true }),
    requestSignature: async () => ({ ok: true }),
    resendSignature: async () => ({ ok: true }),
    cancelSignature: async () => ({ ok: true }),
  }),
}, ["@/lib/auth"]);

const { default: AgreementPage } = await import("./page");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

const company = { legalName: "De Gouden Leeuw Hotels B.V.", fullName: "Jane de Vries", roleTitle: "General manager" };

beforeEach(() => {
  stepData = { company };
  openRequest = null;
  agreement = AGREEMENT;
});

describe("the agreement step", () => {
  test("the text, In short, and who accepts for which company", async () => {
    const html = renderToStaticMarkup(await AgreementPage());
    const shown = text(html);
    expect(html).toContain(`<iframe title="Host Agreement" src="${AGREEMENT.copyUrl}"`);
    expect(html).toContain(`href="${AGREEMENT.url}"`);
    expect(shown).toContain(`Version ${AGREEMENT.version}`);
    expect(shown).toContain("In short");
    expect(shown).toContain("Guests pay you directly");
    expect(shown).toContain("Jane de Vries , General manager for De Gouden Leeuw Hotels B.V.");
    expect(shown).toContain("I'm authorised to sign");
    expect(shown).toContain("Accept");
    expect(shown).toContain("Someone else signs");
    // Nothing to continue to before accepting or asking someone.
    expect(shown).not.toContain("Continue");
  });

  test("an operator's own agreement is a link, not a frame", async () => {
    agreement = { ...AGREEMENT, url: "https://hotel.example/agreement", copyUrl: null, textUrl: null, inShort: [] };
    const html = renderToStaticMarkup(await AgreementPage());
    expect(html).not.toContain("<iframe");
    expect(html).toContain('href="https://hotel.example/agreement"');
    expect(text(html)).not.toContain("In short");
  });

  test("with no text to read there is nothing to accept", async () => {
    agreement = null;
    const shown = text(renderToStaticMarkup(await AgreementPage()));
    expect(shown).toContain("The Host Agreement can't be shown right now.");
    expect(shown).not.toContain("I'm authorised to sign");
    expect(shown).not.toContain("Someone else signs");
  });

  test("waiting for someone else: who, until when, resend, cancel, sign myself; Continue is open", async () => {
    openRequest = {
      signerName: "Piet Bakker",
      signerRole: "Director",
      signerEmail: "piet@example.com",
      lastSentAt: new Date("2026-12-11T10:00:00Z"),
      expiresAt: new Date("2026-12-25T10:00:00Z"),
    };
    const shown = text(renderToStaticMarkup(await AgreementPage()));
    expect(shown).toContain("Waiting for Piet Bakker");
    expect(shown).toContain("We emailed piet@example.com a link to accept. It works until 25 December.");
    for (const label of ["Resend", "Cancel", "I'll sign myself", "Continue"]) expect(shown).toContain(label);
    expect(shown).not.toContain("I'm authorised to sign");
  });

  test("accepted: a receipt and the copy in the inbox", async () => {
    stepData = {
      company,
      "legal-n-boring": {
        hostAgreement: {
          docId: AGREEMENT.docId,
          version: AGREEMENT.version,
          signedAt: "2026-12-11T14:32:00.000Z",
          signerIp: "127.0.0.1",
          signerName: "Jane de Vries",
        },
      },
    };
    const shown = text(renderToStaticMarkup(await AgreementPage()));
    expect(shown).toContain("Accepted");
    expect(shown).toContain(`Version ${AGREEMENT.version}`);
    expect(shown).toContain("11 Dec 2026, 14:32 UTC");
    expect(shown).toContain("By Jane de Vries");
    expect(shown).toContain("A copy is in your inbox.");
    expect(shown).toContain("Continue");
    expect(shown).not.toContain("I'm authorised to sign");
  });
});
