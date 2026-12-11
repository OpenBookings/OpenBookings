import { beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { mockModules } from "@/lib/mock-modules";
import { HOST_AGREEMENT_DOC_ID } from "@openbookings/authz/host-agreement";
import type { OnboardingStepData } from "../_lib/step-data";

let stepData: OnboardingStepData = {};

await mockModules(import.meta.dir, {
  "next/navigation": () => ({
    redirect: (to: string) => {
      throw new Error(`redirect ${to}`);
    },
    useRouter: () => ({ push: () => {} }),
  }),
  "@/lib/auth": () => ({ getServerSession: async () => ({ user: { id: "u-1" } }) }),
  "../_lib/status": () => ({
    getOnboardingContext: async () => ({
      row: { completed_steps: [], stripe_account_id: null, step_data: stepData, signRequestOpen: false, wizardFinished: false },
      hasCompletedOrg: false,
      formerOwner: false,
    }),
    stepRedirect: () => null,
    rowProgress: () => ({ company: "open", hotel: "open", agreement: "open", payments: "none" }),
  }),
  "../actions": () => ({ saveDraft: async () => ({ ok: true }), completeStep: async () => ({ ok: true }), verifyCompanyVat: async () => ({ ok: true }) }),
}, ["@/lib/auth"]);

const { default: CompanyPage } = await import("./page");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

beforeEach(() => {
  stepData = {};
});

describe("the company step", () => {
  test("asks for the company, its numbers, its address and the person filling it in", async () => {
    const shown = text(renderToStaticMarkup(await CompanyPage()));
    for (const label of ["Your company", "Who the agreement is with.", "Legal name", "VAT number", "KvK", "RSIN", "Registered address", "Your name", "Your role", "Privacy", "Continue"]) {
      expect(shown).toContain(label);
    }
    expect(shown).not.toContain("Back");
  });

  test("prefills from the old wizard's legal step", async () => {
    stepData = { "legal-n-boring": { legalCompanyName: "Leeuw B.V.", fullName: "Jane de Vries" } };
    const html = renderToStaticMarkup(await CompanyPage());
    expect(html).toContain('value="Leeuw B.V."');
    expect(html).toContain('value="Jane de Vries"');
  });

  test("a verified VAT number shows the VIES badge", async () => {
    stepData = {
      company: {
        vatNumber: "NL859371246B01",
        vies: { vatNumber: "NL859371246B01", valid: true, requestId: null, checkedAt: "2026-12-11T10:00:00Z" },
      },
    };
    expect(text(renderToStaticMarkup(await CompanyPage()))).toContain("✓ VIES");
  });

  test("a number VIES doesn't know blocks, with a way to email support", async () => {
    stepData = {
      company: {
        vatNumber: "NL859371246B01",
        vies: { vatNumber: "NL859371246B01", valid: false, requestId: null, checkedAt: "2026-12-11T10:00:00Z" },
      },
    };
    const html = renderToStaticMarkup(await CompanyPage());
    expect(text(html)).toContain("VIES doesn't know this VAT number.");
    expect(html).toContain('href="mailto:support@openbookings.co"');
  });

  test("outside the Netherlands the numbers get their generic names", async () => {
    stepData = { company: { registeredAddress: { countryCode: "BE" } } };
    const shown = text(renderToStaticMarkup(await CompanyPage()));
    expect(shown).toContain("Company registration number");
    expect(shown).toContain("Tax identification number");
  });

  test("once the agreement is accepted, the names it states are read-only", async () => {
    stepData = {
      company: { legalName: "Leeuw B.V." },
      "legal-n-boring": {
        hostAgreement: {
          docId: HOST_AGREEMENT_DOC_ID,
          version: HOST_AGREEMENT_DOC_ID.split("@")[1],
          signedAt: "2026-12-11T10:00:00Z",
          ip: "127.0.0.1",
        } as never,
      },
    };
    const html = renderToStaticMarkup(await CompanyPage());
    expect(html).toMatch(/id="legalName"[^>]*readOnly|readOnly[^>]*id="legalName"/i);
    expect(text(html)).toContain("In the Host Agreement you accepted.");
  });
});
