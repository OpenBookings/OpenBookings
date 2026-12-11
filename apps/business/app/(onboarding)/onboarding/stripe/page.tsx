import { redirect } from "next/navigation";

/**
 * The old wizard's Stripe step. Account links issued before 2026-12 return
 * here (`return_url`/`refresh_url`), so it stays as a redirect to the
 * payments step, which resumes where Stripe left off.
 */
export default function OldStripePage() {
  redirect("/onboarding/payments");
}
