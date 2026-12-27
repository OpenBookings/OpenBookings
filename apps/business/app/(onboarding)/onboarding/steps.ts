import { SUPPORT_EMAIL } from "@openbookings/site-config";
/**
 * The four onboarding steps, in order. Each is a page at /onboarding/<step>.
 * The old wizard's slugs (core-info, address, legal, stripe) redirect.
 */
export const ONBOARDING_STEPS = ["company", "hotel", "agreement", "payments"] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** Where a host without a wizard row starts. */
export const WELCOME_PATH = "/onboarding/welcome";

export function stepPath(step: OnboardingStep): string {
  return `/onboarding/${step}`;
}

/** The rail's step labels. */
export const STEP_TITLES: Record<OnboardingStep, string> = {
  company: "Company",
  hotel: "Hotel",
  agreement: "Agreement",
  payments: "Payments",
};

/** Each step page's heading. */
export const STEP_HEADINGS: Record<OnboardingStep, string> = {
  company: "Your company",
  hotel: "Your hotel",
  agreement: "Host Agreement",
  payments: "Get paid directly",
};

/** The line under each heading. The agreement shows its version there instead. */
export const STEP_SUBTITLES: Record<OnboardingStep, string> = {
  company: "Who the agreement is with.",
  hotel: "Photos and rooms come later.",
  agreement: "",
  payments: "Guests pay into your own Stripe account.",
};

/** Where onboarding's "Email support" links go. */
export const SUPPORT_MAILTO = `mailto:${SUPPORT_EMAIL}`;
