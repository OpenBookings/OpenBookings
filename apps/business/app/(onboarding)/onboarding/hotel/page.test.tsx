import { beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { mockModules } from "@/lib/mock-modules";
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
      row: { completed_steps: ["company"], stripe_account_id: null, step_data: stepData, signRequestOpen: false, wizardFinished: false },
      hasCompletedOrg: false,
      formerOwner: false,
    }),
    stepRedirect: () => null,
    rowProgress: () => ({ company: "complete", hotel: "open", agreement: "open", payments: "none" }),
  }),
  "../actions": () => ({
    saveDraft: async () => ({ ok: true }),
    completeStep: async () => ({ ok: true }),
    sendSmallHotelEnquiry: async () => ({ ok: true }),
  }),
}, ["@/lib/auth"]);

const { default: HotelPage } = await import("./page");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

beforeEach(() => {
  stepData = {};
});

describe("the hotel step", () => {
  test("asks for the name, rooms, a phone for guests and the address", async () => {
    const shown = text(renderToStaticMarkup(await HotelPage()));
    for (const label of ["Your hotel", "Photos and rooms come later.", "Hotel name", "Rooms", "Phone for guests", "Address", "Back", "Continue"]) {
      expect(shown).toContain(label);
    }
    expect(shown).not.toContain("Tell us about your hotel");
  });

  test("prefills from the old wizard's property name and address", async () => {
    stepData = {
      "core-info-text": { displayName: "Hotel De Gouden Leeuw" },
      "core-info-location": { streetAddress: "Herengracht 214", city: "Amsterdam", country: "Netherlands", coordinates: [4.89, 52.37] },
    };
    const html = renderToStaticMarkup(await HotelPage());
    expect(html).toContain('value="Hotel De Gouden Leeuw"');
    expect(html).toContain('value="Herengracht 214"');
  });

  test("below the room minimum: Continue is off and the enquiry is offered", async () => {
    stepData = { hotel: { rooms: 12, address: { city: "Utrecht" } } };
    const html = renderToStaticMarkup(await HotelPage());
    const shown = text(html);
    expect(shown).toContain("OpenBookings is for hotels with 20 rooms or more for now.");
    expect(shown).toContain("Tell us about your hotel");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>Continue<\/button>/);
    expect(html).toContain('value="Utrecht"');
  });
});
