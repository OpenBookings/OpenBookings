import { describe, expect, test } from "bun:test";
import type { OnboardingProgress } from "./progress";
import { phoneStepLine, railSteps } from "./rail";

const fresh: OnboardingProgress = { company: "open", hotel: "open", agreement: "open", payments: "none" };

describe("the rail", () => {
  test("a fresh host on step 1: company is now, the rest to do, only company links", () => {
    const steps = railSteps(fresh, "company");
    expect(steps.map((s) => [s.step, s.title, s.state])).toEqual([
      ["company", "Company", "now"],
      ["hotel", "Hotel", "todo"],
      ["agreement", "Agreement", "todo"],
      ["payments", "Payments", "todo"],
    ]);
    expect(steps.map((s) => s.href)).toEqual(["/onboarding/company", null, null, null]);
  });

  test("on the agreement: company and hotel done, payments reachable", () => {
    const progress: OnboardingProgress = { ...fresh, company: "complete", hotel: "complete" };
    const steps = railSteps(progress, "agreement");
    expect(steps.map((s) => s.state)).toEqual(["done", "done", "now", "todo"]);
    expect(steps.map((s) => s.href)).toEqual([
      "/onboarding/company",
      "/onboarding/hotel",
      "/onboarding/agreement",
      "/onboarding/payments",
    ]);
  });

  test("an accepted agreement is done; waiting for a signer is not, and says so", () => {
    const accepted = railSteps({ company: "complete", hotel: "complete", agreement: "accepted", payments: "none" }, "payments");
    expect(accepted.map((s) => s.state)).toEqual(["done", "done", "done", "now"]);

    const waiting = railSteps(
      { company: "complete", hotel: "complete", agreement: "awaiting-signer", payments: "none" },
      "payments",
    );
    expect(waiting[2]).toMatchObject({ state: "todo", note: "Waiting" });
  });

  test("the current step is 'now' even when its data is complete (going back)", () => {
    const steps = railSteps({ ...fresh, company: "complete" }, "company");
    expect(steps[0]!.state).toBe("now");
  });

  test("a hotel below the room minimum keeps the agreement and payments shut", () => {
    const steps = railSteps({ ...fresh, company: "complete", hotel: "below-minimum" }, "hotel");
    expect(steps.map((s) => s.href)).toEqual(["/onboarding/company", "/onboarding/hotel", null, null]);
  });

  test("Stripe having the details marks payments done", () => {
    const steps = railSteps({ company: "complete", hotel: "complete", agreement: "accepted", payments: "submitted" }, "agreement");
    expect(steps[3]!.state).toBe("done");
  });
});

describe("the phone step line", () => {
  test("names the step and counts", () => {
    expect(phoneStepLine("agreement")).toBe("Agreement · 3 of 4");
    expect(phoneStepLine("company")).toBe("Company · 1 of 4");
  });
});
