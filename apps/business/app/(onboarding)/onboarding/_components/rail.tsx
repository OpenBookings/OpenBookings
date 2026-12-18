import Link from "next/link";
import { CheckIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import type { OnboardingStep } from "../steps";
import type { OnboardingProgress } from "../_lib/progress";
import { phoneStepLine, railSteps, type RailStep } from "../_lib/rail";
import { OnboardingBrand } from "@/components/onboarding/brand";
import { DraftSaveStatus } from "./draft-save-status";

function StepDot({ step, index }: { step: RailStep; index: number }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums",
        step.state === "done" && "border-transparent bg-surface-overlay text-state-positive",
        step.state === "now" && "border-transparent bg-primary font-semibold text-primary-foreground",
        step.state === "todo" && "border-line-strong",
      )}
    >
      {step.state === "done" ? <CheckIcon className="size-3.5" strokeWidth={2.5} /> : index + 1}
    </span>
  );
}

function RailItem({ step, index }: { step: RailStep; index: number }) {
  const className = cn(
    "grid grid-cols-[24px_1fr] items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors",
    step.state === "now" ? "bg-surface-raised text-foreground" : "text-muted-foreground",
    step.href && step.state !== "now" && "hover:bg-surface-raised/60 hover:text-foreground",
  );
  const body = (
    <>
      <StepDot step={step} index={index} />
      <span className="flex items-baseline justify-between gap-2">
        {step.title}
        {step.note ? <span className="text-xs text-muted-foreground">{step.note}</span> : null}
      </span>
    </>
  );
  return (
    <li>
      {step.href ? (
        <Link
          href={step.href}
          className={className}
          aria-current={step.state === "now" ? "step" : undefined}
          data-state={step.state}
        >
          {body}
          <span className="sr-only">{step.state === "done" ? " (done)" : ""}</span>
        </Link>
      ) : (
        <span className={cn(className, "opacity-70")} data-state={step.state}>
          {body}
        </span>
      )}
    </li>
  );
}

/**
 * The desktop rail: the logo, the four named steps (done / now / to do) and
 * "Saved as you go" (or, when a draft save failed, why). Hidden on phones, where PhoneSteps takes its place.
 */
export function OnboardingRail({ progress, current }: { progress: OnboardingProgress; current: OnboardingStep }) {
  const steps = railSteps(progress, current);
  return (
    <aside className="sticky top-0 hidden h-dvh w-[280px] shrink-0 flex-col gap-12 border-r bg-surface-frame px-6 py-8 md:flex">
      <OnboardingBrand />
      <nav aria-label="Onboarding steps">
        <ol className="grid gap-1.5">
          {steps.map((step, i) => (
            <RailItem key={step.step} step={step} index={i} />
          ))}
        </ol>
      </nav>
      <DraftSaveStatus />
    </aside>
  );
}

/** Phones: "Agreement · 3 of 4" over four segment bars. */
export function PhoneSteps({ progress, current }: { progress: OnboardingProgress; current: OnboardingStep }) {
  const steps = railSteps(progress, current);
  return (
    <div className="grid gap-3 px-4 pt-6 md:hidden">
      <p className="text-xs text-muted-foreground">{phoneStepLine(current)}</p>
      <div className="flex gap-1" aria-hidden>
        {steps.map((step) => (
          <span
            key={step.step}
            data-state={step.state}
            className={cn(
              "h-0.75 flex-1 rounded-full",
              step.state === "done" && "bg-muted-foreground",
              step.state === "now" && "bg-primary",
              step.state === "todo" && "bg-surface-overlay",
            )}
          />
        ))}
      </div>
    </div>
  );
}
