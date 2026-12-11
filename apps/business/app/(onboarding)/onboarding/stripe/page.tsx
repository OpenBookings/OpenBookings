import { getServerSession } from "@/lib/auth";
import { redirect } from "next/navigation";
import { VerifyStep } from "../_steps/verify";
import { getOnboardingContext, getOnboardingStatus, stepRedirect } from "../_lib/status";

/**
 * The old wizard's Stripe step. Account links already issued return here
 * (`return_url`/`refresh_url`), so it keeps resuming until the payments page
 * replaces it (then this becomes a redirect to /onboarding/payments).
 */
export default async function StripePage() {
  const session = await getServerSession();

  const ctx = await getOnboardingContext(session!.user.id);
  const target = stepRedirect(ctx, "payments");
  if (target) redirect(target === "no-access" ? "/onboarding" : target);

  const initialStatus = await getOnboardingStatus(ctx);
  return <VerifyStep initialStatus={initialStatus} />;
}
