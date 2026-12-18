import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { FileTextIcon, UserRoundIcon, WalletCardsIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { SectionLabel } from "@/components/dashboard/page-header";
import { getServerSession } from "@/lib/auth";
import { OnboardingBrand } from "@/components/onboarding/brand";
import { getOnboardingContext, resolveOnboardingRedirect } from "../_lib/status";
import { welcomeTitle } from "../_lib/welcome";
import { WELCOME_PATH } from "../steps";
import { WelcomeActions } from "./client";

export const metadata: Metadata = { title: "Welcome" };

/** What a host needs before step 1: a host who stops to look for a tax number gives up. */
const AT_HAND = [
  { icon: FileTextIcon, text: "Company registration, tax and VAT numbers" },
  { icon: UserRoundIcon, text: "Someone who can sign for the company" },
  { icon: WalletCardsIcon, text: "A Stripe account, or 10 minutes" },
] as const;

/**
 * Screen A: before step 1. Only for a host who hasn't started: one with a
 * wizard row resumes where their data leaves them, and a finished host goes
 * to the dashboard (or the no-access page).
 */
export default async function WelcomePage() {
  const session = await getServerSession();
  const target = resolveOnboardingRedirect(await getOnboardingContext(session!.user.id));
  if (target !== WELCOME_PATH) redirect(target === "no-access" ? "/onboarding" : target);

  const user = session!.user as { firstName?: string | null; name?: string | null };

  return (
    <div className="relative grid min-h-dvh place-items-center px-4 py-24">
      <OnboardingBrand className="absolute top-8 left-4 md:left-10" />
      <Card className="relative w-full max-w-[500px] gap-8 px-6 py-10 md:px-12 md:pt-12">
        <div aria-hidden className="spectrum-hairline absolute inset-x-6 top-0" />
        <div className="grid gap-2.5">
          <h1 className="font-serif text-[34px] leading-[1.05] md:text-[40px]">{welcomeTitle(user)}</h1>
          <p className="text-[15px] text-muted-foreground">Four steps. About 15 minutes.</p>
        </div>
        <div className="grid gap-4">
          <SectionLabel>Handy to have at hand</SectionLabel>
          <ul className="grid gap-4">
            {AT_HAND.map(({ icon: Icon, text }) => (
              <li key={text} className="grid grid-cols-[32px_1fr] items-center gap-3.5 text-[15px]">
                <span className="flex size-8 items-center justify-center rounded-lg bg-surface-overlay">
                  <Icon aria-hidden className="size-4 text-muted-foreground" />
                </span>
                {text}
              </li>
            ))}
          </ul>
        </div>
        <WelcomeActions />
      </Card>
    </div>
  );
}
