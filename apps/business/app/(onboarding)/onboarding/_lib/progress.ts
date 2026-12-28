import type { InForce } from "@openbookings/site-config/legal";
import { MIN_HOTEL_ROOMS } from "@openbookings/authz/host-onboarding";
import { isCurrentHostAgreement } from "./host-agreement";
import { compactVat, companyData, hotelData, validateStep, type OnboardingStepData } from "./step-data";
import type { OnboardingStep } from "../steps";

/**
 * Where a host stands in the four steps, derived from the data they saved and
 * never from the old wizard's step slugs. A host who started in the old wizard
 * resumes wherever their data leaves them: their old answers prefill the new
 * steps (see companyData/hotelData), and a step is done only once it holds
 * everything the new step asks for. Pure.
 */
export type OnboardingProgress = {
  company: "complete" | "open";
  /** `below-minimum`: fewer than MIN_HOTEL_ROOMS rooms; the host can't continue (P11). */
  hotel: "complete" | "open" | "below-minimum";
  /** `awaiting-signer`: the host asked someone else to accept, and that request is still open. */
  agreement: "accepted" | "awaiting-signer" | "open";
  /** `submitted`: Stripe has the host's details (details_submitted), whether or not it has finished reviewing them. */
  payments: "none" | "started" | "submitted";
};

export type ProgressInput = {
  stepData: OnboardingStepData;
  /** The Host Agreement in force, or null when that can't be told. */
  agreement: InForce | null;
  /** Steps the host finished with Continue. Old wizard slugs in here count for nothing. */
  completedSteps?: readonly string[];
  /** An unexpired request to someone else to accept the agreement. */
  signRequestOpen?: boolean;
  /** Stripe's `details_submitted` for the wizard's account, when known. */
  detailsSubmitted?: boolean | null;
};

export function deriveProgress(input: ProgressInput): OnboardingProgress {
  const done = new Set(input.completedSteps ?? []);
  const stepData = input.stepData;

  const company = companyData(stepData);
  const vatNumber = company.vatNumber ? compactVat(company.vatNumber) : "";
  // A number VIES said it doesn't know blocks the step until it changes.
  const viesInvalid = company.vies?.vatNumber === vatNumber && company.vies.valid === false;
  const companyComplete = done.has("company") && !viesInvalid && validateStep("company", company).ok;

  const hotel = hotelData(stepData);
  const belowMinimum = typeof hotel.rooms === "number" && hotel.rooms < MIN_HOTEL_ROOMS;
  const hotelComplete = done.has("hotel") && validateStep("hotel", hotel).ok;

  const agreement = isCurrentHostAgreement(stepData["legal-n-boring"]?.hostAgreement, input.agreement)
    ? "accepted"
    : input.signRequestOpen
      ? "awaiting-signer"
      : "open";

  const payments = input.detailsSubmitted ? "submitted" : stepData.stripe_account_id ? "started" : "none";

  return {
    company: companyComplete ? "complete" : "open",
    hotel: belowMinimum ? "below-minimum" : hotelComplete ? "complete" : "open",
    agreement,
    payments,
  };
}

/**
 * Whether a host may open `step` yet. Company first, then hotel; the agreement
 * and payments need both. Payments does not wait for the agreement: the host
 * may be waiting for someone else to accept it (Q3).
 */
export function stepReachable(progress: OnboardingProgress, step: OnboardingStep): boolean {
  switch (step) {
    case "company":
      return true;
    case "hotel":
      return progress.company === "complete";
    case "agreement":
    case "payments":
      return progress.company === "complete" && progress.hotel === "complete";
  }
}

/** The step a host resumes on: the first one not done. Waiting for a signer counts as done here. */
export function firstOpenStep(progress: OnboardingProgress): OnboardingStep {
  if (progress.company !== "complete") return "company";
  if (progress.hotel !== "complete") return "hotel";
  if (progress.agreement === "open") return "agreement";
  return "payments";
}
