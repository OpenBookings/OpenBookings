import { ONBOARDING_STEPS, STEP_TITLES, stepPath, type OnboardingStep } from "../steps";
import { stepReachable, type OnboardingProgress } from "./progress";

/**
 * The onboarding rail (desktop) and step line (phones), derived from the
 * host's progress. Pure, so the rail's states are tested without rendering.
 */
export type RailStep = {
  step: OnboardingStep;
  title: string;
  /** `now`: the page the host is on. `done`: its data is complete. */
  state: "done" | "now" | "todo";
  /** Where the step links to, or null while it can't be opened yet. */
  href: string | null;
  /** A word beside the title, e.g. "Waiting" while someone else is asked to sign. */
  note?: string;
};

function stepDone(progress: OnboardingProgress, step: OnboardingStep): boolean {
  switch (step) {
    case "company":
      return progress.company === "complete";
    case "hotel":
      return progress.hotel === "complete";
    case "agreement":
      return progress.agreement === "accepted";
    case "payments":
      return progress.payments === "submitted";
  }
}

export function railSteps(progress: OnboardingProgress, current: OnboardingStep): RailStep[] {
  return ONBOARDING_STEPS.map((step) => {
    const state = step === current ? "now" : stepDone(progress, step) ? "done" : "todo";
    const waiting = step === "agreement" && progress.agreement === "awaiting-signer" && state !== "now";
    return {
      step,
      title: STEP_TITLES[step],
      state,
      href: step === current || stepReachable(progress, step) ? stepPath(step) : null,
      ...(waiting ? { note: "Waiting" } : {}),
    };
  });
}

/** "Agreement · 3 of 4", above the segment bars on a phone. */
export function phoneStepLine(current: OnboardingStep): string {
  return `${STEP_TITLES[current]} · ${ONBOARDING_STEPS.indexOf(current) + 1} of ${ONBOARDING_STEPS.length}`;
}
