import { beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { mockModules } from "@/lib/mock-modules";
import { HOST_AGREEMENT_DOC_ID, HOST_AGREEMENT_VERSION } from "@openbookings/authz/host-agreement";
import type { Agreements } from "../_lib/host-agreement";
import type { OnboardingStepData } from "../_lib/step-data";

let stepData: OnboardingStepData = {};
let openRequest: unknown = null;
const current = { docId: HOST_AGREEMENT_DOC_ID, version: HOST_AGREEMENT_VERSION, documentUrl: "x", contentHash: null };
let agreements: Agreements = { current, upcoming: null };

await mockModules(import.meta.dir, {
  "next/navigation": () => ({
    redirect: (to: string) => {
      throw new Error(`redirect ${to}`);
    },
    useRouter: () => ({ push: () => {}, refresh: () => {} }),
  }),
  "@/lib/auth": () => ({ getServerSession: async () => ({ user: { id: "u-1" } }) }),
  // The text is MDX, which only Next compiles; a stub stands in.
  "@/lib/legal/host-agreement": () => ({
    currentHostAgreement: () => ({
      version: HOST_AGREEMENT_VERSION,
      inShort: ["Guests pay you directly", "4.5% of the room price incl. VAT", "Never on tourist tax", "Ranked by price, nothing for sale"],
      load: async () => ({ default: () => "AGREEMENT-TEXT", title: "Host Agreement" }),
    }),
  }),
  "@/lib/onboarding/sign-requests": () => ({ openSignRequest: async () => openRequest }),
  "@/lib/onboarding/sign-request-deps": () => ({ signRequestDeps: () => ({}) }),
  "../_lib/status": () => ({
    getOnboardingContext: async () => ({
      row: { completed_steps: ["company", "hotel"], stripe_account_id: null, step_data: stepData, signRequestOpen: false, agreements, wizardFinished: false },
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
  agreements = { current, upcoming: null };
});

describe("the agreement step", () => {
  test("the text, In short, and who accepts for which company", async () => {
    const shown = text(renderToStaticMarkup(await AgreementPage()));
    expect(shown).toContain("Host Agreement");
    expect(shown).toContain(`Version ${HOST_AGREEMENT_VERSION}`);
    expect(shown).toContain("AGREEMENT-TEXT");
    expect(shown).toContain("In short");
    expect(shown).toContain("4.5% of the room price incl. VAT");
    expect(shown).toContain("Jane de Vries , General manager for De Gouden Leeuw Hotels B.V.");
    expect(shown).toContain("I'm authorised to sign");
    expect(shown).toContain("Accept");
    expect(shown).toContain("Someone else signs");
    // Nothing to continue to before accepting or asking someone.
    expect(shown).not.toContain("Continue");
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
          docId: HOST_AGREEMENT_DOC_ID,
          version: HOST_AGREEMENT_VERSION,
          signedAt: "2026-12-11T14:32:00.000Z",
          signerIp: "127.0.0.1",
          signerName: "Jane de Vries",
        },
      },
    };
    const shown = text(renderToStaticMarkup(await AgreementPage()));
    expect(shown).toContain("Accepted");
    expect(shown).toContain(`Version ${HOST_AGREEMENT_VERSION}`);
    expect(shown).toContain("11 Dec 2026, 14:32 UTC");
    expect(shown).toContain("By Jane de Vries");
    expect(shown).toContain("A copy is in your inbox.");
    expect(shown).toContain("Continue");
    expect(shown).not.toContain("I'm authorised to sign");
  });

  describe("while another version is announced", () => {
    const upcoming = { docId: "host-agreement@9.9", version: "9.9", documentUrl: "x", contentHash: "v1:x", effectiveAt: new Date("2027-01-31T23:00:00Z"), summary: "Commission changes." };
    const signed = (docId: string) => ({ docId, version: "x", signedAt: "2026-12-11T14:32:00.000Z", signerIp: "127.0.0.1", signerName: "Jane de Vries" });
    beforeEach(() => {
      agreements = { current, upcoming };
    });

    test("first the current one, as always", async () => {
      const shown = text(renderToStaticMarkup(await AgreementPage()));
      expect(shown).toContain(`Version ${HOST_AGREEMENT_VERSION}`);
      expect(shown).not.toContain("Commission changes.");
    });

    test("then the announced one: what changes, from when, and its own Accept", async () => {
      stepData = { company, "legal-n-boring": { hostAgreement: signed(current.docId) } };
      const shown = text(renderToStaticMarkup(await AgreementPage()));
      expect(shown).toContain("Version 9.9");
      expect(shown).toContain(`Version ${HOST_AGREEMENT_VERSION} accepted`);
      expect(shown).toContain("Changes on 1 February 2027");
      expect(shown).toContain("Commission changes.");
      expect(shown).toContain("I'm authorised to sign");
      expect(shown).not.toContain("Continue");
      expect(shown).not.toContain("In short");
    });

    test("both accepted: one receipt for the two", async () => {
      stepData = { company, "legal-n-boring": { hostAgreement: signed(current.docId), upcomingAgreements: { [upcoming.docId]: signed(upcoming.docId) } } };
      const shown = text(renderToStaticMarkup(await AgreementPage()));
      expect(shown).toContain(`${HOST_AGREEMENT_VERSION}, and 9.9 from 1 February 2027`);
      expect(shown).toContain("Continue");
    });
  });
});
