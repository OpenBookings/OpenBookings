import Link from "next/link";
import type { ReactNode } from "react";
import { HOST_PRIVACY_PATH } from "@openbookings/authz/host-onboarding";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The bar under a step: Back (or, on step 1, the Privacy link) on the left,
 * the step's main action on the right. Sticky at the bottom, so on a phone
 * the action stays in reach under stacked content.
 */
export function StepBar({
  back,
  privacy,
  primary,
  wide,
}: {
  /** Where Back goes. */
  back?: string;
  /** Show the link to the hosts' privacy notice instead of Back. */
  privacy?: boolean;
  /** The step's main button, or nothing (the agreement before accepting). */
  primary?: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="sticky bottom-0 z-10 border-t bg-background">
      <div
        className={cn(
          "mx-auto flex w-full items-center justify-between gap-4 px-4 py-4 md:px-12",
          wide ? "max-w-6xl" : "max-w-3xl",
        )}
      >
        <div>
          {back ? (
            <Button asChild variant="outline" size="lg">
              <Link href={back}>Back</Link>
            </Button>
          ) : privacy ? (
            <Link
              href={HOST_PRIVACY_PATH}
              className="text-sm text-muted-foreground underline decoration-line-strong underline-offset-4 hover:text-foreground"
            >
              Privacy
            </Link>
          ) : null}
        </div>
        {primary ? <div className="flex items-center gap-3">{primary}</div> : null}
      </div>
    </div>
  );
}
