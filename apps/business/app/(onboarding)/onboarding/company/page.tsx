import type { Metadata } from "next";
import { STEP_HEADINGS } from "../steps";
import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth";
import { getOnboardingContext, rowProgress, stepRedirect } from "../_lib/status";
import { companyData, compactVat } from "../_lib/step-data";
import { isCurrentHostAgreement } from "../_lib/host-agreement";
import { companyFormValues } from "../_lib/company-form";
import { CompanyStep, type InitialVies } from "./client";

export const metadata: Metadata = { title: STEP_HEADINGS.company };

/** Step 1 (screen B): who the agreement is with, and the company data DAC7 needs. */
export default async function CompanyPage() {
  const session = await getServerSession();
  const ctx = await getOnboardingContext(session!.user.id);
  const target = stepRedirect(ctx, "company");
  if (target) redirect(target === "no-access" ? "/onboarding" : target);
  const row = ctx.row!;

  const stored = companyData(row.step_data);
  const values = companyFormValues(stored);
  // The server's last VIES answer, if it is about the number in the form.
  // With what it said about the company, for the "from VIES" marks.
  const vies: InitialVies =
    stored.vies && stored.vies.vatNumber === compactVat(values.vatNumber)
      ? {
          vatNumber: stored.vies.vatNumber,
          status: stored.vies.valid ? "verified" : "invalid",
          name: stored.vies.valid ? (stored.vies.name ?? null) : null,
          address: stored.vies.valid ? (stored.vies.address ?? null) : null,
        }
      : null;

  return (
    <CompanyStep
      progress={rowProgress(row)}
      initial={values}
      initialVies={vies}
      locked={isCurrentHostAgreement(row.step_data["legal-n-boring"]?.hostAgreement, row.agreement)}
    />
  );
}
