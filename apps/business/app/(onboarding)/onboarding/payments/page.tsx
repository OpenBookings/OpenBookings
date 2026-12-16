import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth";
import { openSignRequest } from "@/lib/onboarding/sign-requests";
import { signRequestDeps } from "@/lib/onboarding/sign-request-deps";
import { getOnboardingContext, getOnboardingStatus, rowProgress, stepRedirect, type OnboardingStatus } from "../_lib/status";
import { PaymentsStep } from "./client";

export const metadata: Metadata = { title: "Payments" };

/**
 * Step 4 (screens E and G): get paid directly into the host's own Stripe
 * account. Stripe sends the host back here (account links' return_url).
 */
export default async function PaymentsPage() {
  const session = await getServerSession();
  const userId = session!.user.id;
  const ctx = await getOnboardingContext(userId);
  const target = stepRedirect(ctx, "payments");
  if (target) redirect(target === "no-access" ? "/onboarding" : target);
  const row = ctx.row!;

  // Stripe not answering is no reason to fail the page: the browser asks
  // again (and shows a loader meanwhile).
  const status: OnboardingStatus | null = await getOnboardingStatus(ctx).catch(() => null);
  if (status?.onboardingCompleted) redirect("/dashboard");

  const progress = status?.progress ?? rowProgress(row);
  const request = progress.agreement === "awaiting-signer" ? await openSignRequest(signRequestDeps(), userId) : null;

  return <PaymentsStep progress={progress} initialStatus={status} signerName={request?.signerName ?? null} />;
}
