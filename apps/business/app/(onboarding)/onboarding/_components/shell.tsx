import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { OnboardingStep } from "../steps";
import type { OnboardingProgress } from "../_lib/progress";
import { OnboardingRail, PhoneSteps } from "./rail";

/**
 * One onboarding step's screen: the rail on the left (desktop) or the step
 * line on top (phones), the step's content, and its bottom bar.
 *
 * Each step page renders this itself rather than the layout, so the rail is
 * drawn from the progress the page just read: a layout keeps its first render
 * across client navigations and would show a finished step as still open.
 */
export function OnboardingShell({
  progress,
  current,
  wide,
  bar,
  children,
}: {
  progress: OnboardingProgress;
  current: OnboardingStep;
  /** The agreement and payments screens: two columns on desktop. */
  wide?: boolean;
  /** The StepBar. */
  bar?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh">
      <OnboardingRail progress={progress} current={current} />
      <div className="flex min-w-0 flex-1 flex-col">
        <PhoneSteps progress={progress} current={current} />
        <div
          className={cn(
            "mx-auto grid w-full flex-1 content-start gap-8 px-4 pt-8 pb-12 md:px-12 md:pt-20",
            wide ? "max-w-6xl" : "max-w-3xl",
          )}
        >
          {children}
        </div>
        {bar}
      </div>
    </div>
  );
}

/** The step's title (Gloock) and the one line under it. */
export function StepHeading({ title, subtitle }: { title: ReactNode; subtitle?: ReactNode }) {
  return (
    <div className="grid gap-2.5">
      <h1 className="text-balance font-serif text-[30px] leading-[1.1] md:text-[38px]">{title}</h1>
      {subtitle ? <p className="text-[15px] text-muted-foreground">{subtitle}</p> : null}
    </div>
  );
}
