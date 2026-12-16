import type { Metadata } from "next";
import { getServerSession } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getOnboardingContext, resolveOnboardingRedirect } from "./_lib/status";

export const metadata: Metadata = { title: "Onboarding" };

export default async function OnboardingPage() {
  // proxy.ts already guarantees a valid, business-typed session for every
  // request under /onboarding/*, so this only needs the user id.
  const session = await getServerSession();

  const target = resolveOnboardingRedirect(await getOnboardingContext(session!.user.id));

  // Rendered, not redirected: the wizard is done and the dashboard would send
  // this user straight back here.
  if (target === "no-access") {
    return (
      <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="font-serif text-[30px] leading-[1.1]">You no longer have access to this organisation</h1>
        <p className="text-sm text-muted-foreground">
          You were removed from the organisation you set up. Ask one of its owners to invite
          you again if you still need access.
        </p>
      </div>
    );
  }

  redirect(target);
}
