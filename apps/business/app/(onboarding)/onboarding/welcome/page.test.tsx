import { beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { mockModules } from "@/lib/mock-modules";

class Redirect extends Error {}
let target = "/onboarding/welcome";

await mockModules(import.meta.dir, {
  "next/navigation": () => ({
    redirect: (to: string) => {
      throw new Redirect(to);
    },
    useRouter: () => ({ push: () => {} }),
  }),
  "@/lib/auth": () => ({
    getServerSession: async () => ({ user: { id: "u-1", name: "Jane de Vries", firstName: "Jane" } }),
  }),
  "../_lib/status": () => ({
    getOnboardingContext: async () => ({ row: null, hasCompletedOrg: false, formerOwner: false }),
    resolveOnboardingRedirect: () => target,
  }),
  "../actions": () => ({ saveDraft: async () => ({ ok: true }), sendSmallHotelEnquiry: async () => ({ ok: true }) }),
}, ["@/lib/auth"]);

const { default: WelcomePage } = await import("./page");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

beforeEach(() => {
  target = "/onboarding/welcome";
});

describe("the welcome screen", () => {
  test("greets by first name and lists what to have at hand", async () => {
    const shown = text(renderToStaticMarkup(await WelcomePage()));
    expect(shown).toContain("Welcome, Jane");
    expect(shown).toContain("Four steps. About 15 minutes.");
    expect(shown).toContain("Handy to have at hand");
    expect(shown).toContain("Company registration, tax and VAT numbers");
    expect(shown).toContain("Someone who can sign for the company");
    expect(shown).toContain("A Stripe account, or 10 minutes");
    expect(shown).toContain("For hotels with 20+ rooms");
    expect(shown).toContain("Start");
  });

  test("one spectrum hairline", async () => {
    const html = renderToStaticMarkup(await WelcomePage());
    expect(html.match(/spectrum-hairline/g)).toHaveLength(1);
  });

  test("a host who already started resumes instead", async () => {
    target = "/onboarding/hotel";
    await expect(WelcomePage()).rejects.toThrow("/onboarding/hotel");
  });

  test("no access is shown by the onboarding index", async () => {
    target = "no-access";
    await expect(WelcomePage()).rejects.toThrow("/onboarding");
  });
});
