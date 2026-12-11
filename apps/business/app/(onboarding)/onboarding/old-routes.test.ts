import { describe, expect, test } from "bun:test";
import { mockModules } from "@/lib/mock-modules";

await mockModules(import.meta.dir, {
  "next/navigation": () => ({
    redirect: (to: string) => {
      throw new Error(`redirect ${to}`);
    },
  }),
});

/**
 * The old wizard's pages (before 2026-12): bookmarks and open tabs land on
 * /onboarding, which resolves the step the saved data calls for. Account
 * links already issued return to /onboarding/stripe, which resumes on the
 * payments step.
 */
describe("old onboarding routes", () => {
  for (const step of ["core-info", "address", "legal"]) {
    test(`/onboarding/${step} goes to /onboarding`, async () => {
      const { default: Page } = await import(`./${step}/page`);
      expect(() => Page()).toThrow("redirect /onboarding");
    });
  }

  test("/onboarding/stripe goes to the payments step", async () => {
    const { default: Page } = await import("./stripe/page");
    expect(() => Page()).toThrow("redirect /onboarding/payments");
  });
});
