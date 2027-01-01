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
      row: { completed_steps: [], stripe_account_id: null, step_data: stepData, signRequestOpen: false, agreements: { current: { docId: HOST_AGREEMENT_DOC_ID }, upcoming: null }, wizardFinished: false },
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
  test("on arrival, two questions: the country and the VAT number", async () => {
    const shown = text(renderToStaticMarkup(await CompanyPage()));
    for (const label of ["Your company", "Who the agreement is with.", "Registered in", "VAT number", "Privacy", "Continue"]) {
      expect(shown).toContain(label);
    }
    expect(shown).toContain("We look the company up in the EU's VAT register and fill in what it knows.");
    expect(shown).not.toContain("Legal name");
    expect(shown).not.toContain("Back");
  });

  test("once VIES answered, the company, its numbers, its address and the person filling it in", async () => {
    stepData = {
      company: {
        vatNumber: "NL859371244B01",
        vies: {
          vatNumber: "NL859371244B01",
          valid: true,
          requestId: null,
          checkedAt: "2026-12-11T10:00:00Z",
          name: "De Gouden Leeuw Hotels B.V.",
        },
      },
    };
    const shown = text(renderToStaticMarkup(await CompanyPage()));
    for (const label of ["Legal name", "KvK number", "RSIN", "From your VAT number. Different in a fiscal unity.", "Registered address", "Your name", "Your role", "Tax number issued by another country?"]) {
      expect(shown).toContain(label);
    }
  });

  test("a returning host sees the whole form, with what VIES filled in marked", async () => {
    stepData = {
      company: {
        legalName: "De Gouden Leeuw Hotels B.V.",
        vatNumber: "NL859371244B01",
        vies: {
          vatNumber: "NL859371244B01",
          valid: true,
          requestId: null,
          checkedAt: "2026-12-11T10:00:00Z",
          name: "De Gouden Leeuw Hotels B.V.",
        },
      },
    };
    const shown = text(renderToStaticMarkup(await CompanyPage()));
    expect(shown).toContain("from VIES");
    stepData = { company: { ...stepData.company!, legalName: "Leeuw B.V." } };
    expect(text(renderToStaticMarkup(await CompanyPage()))).not.toContain("from VIES");
  });

  test("Greece's VAT prefix chip says EL", async () => {
    stepData = { company: { registeredAddress: { countryCode: "GR" } } };
    expect(renderToStaticMarkup(await CompanyPage())).toMatch(/>EL<\/span>/);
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

  test("Belgium: the enterprise number is one quiet row, from the VAT number", async () => {
    stepData = { company: { vatNumber: "BE0123456749", fullName: "Jane", registeredAddress: { countryCode: "BE" } } };
    const shown = text(renderToStaticMarkup(await CompanyPage()));
    expect(shown).toContain("Enterprise number");
    expect(shown).toContain("0123.456.749");
    expect(shown).toContain("Your registration and tax number. It's in your VAT number.");
    expect(shown).not.toContain("RSIN");
  });

  test("Germany: the register court and number, and a note that VIES shares no name or address", async () => {
    stepData = { company: { vatNumber: "DE123456788", fullName: "Jane", registeredAddress: { countryCode: "DE" } } };
    const html = renderToStaticMarkup(await CompanyPage());
    const shown = text(html);
    expect(shown).toContain("VAT number (USt-IdNr.)");
    expect(shown).toContain("Handelsregister");
    expect(html).toContain('placeholder="Amtsgericht München"');
    expect(shown).toContain("W-IdNr. or Steuernummer");
    expect(shown).toContain("Germany doesn't share names or addresses with VIES.");
  });

  test("once the agreement is accepted, the names it states are read-only", async () => {
    stepData = {
      company: { legalName: "Leeuw B.V.", fullName: "Jane de Vries" },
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
