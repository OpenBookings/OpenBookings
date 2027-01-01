"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { CheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineLoader } from "@/components/dashboard/inline-loader";
import { completeOnboarding, provisionStripeAccount } from "../actions";
import { StepHeading } from "@/components/onboarding/step-heading";
import { OnboardingShell } from "../_components/shell";
import { StepBar } from "../_components/step-bar";
import { PayoutReceipt } from "../_components/payout-receipt";
import type { OnboardingProgress } from "../_lib/progress";
import type { OnboardingStatus } from "../_lib/status";
import { completionErrorMessage, paymentsView } from "../_lib/payments-view";
import { STEP_HEADINGS, STEP_SUBTITLES, SUPPORT_MAILTO, stepPath } from "../steps";

// Fixed, same-origin endpoint — never built from user input.
const STATUS_ENDPOINT = "/api/onboarding/status";
const fetchStatus = () =>
  fetch(STATUS_ENDPOINT, { credentials: "same-origin" }).then((r) => {
    if (!r.ok) throw new Error("Failed to fetch status");
    return r.json() as Promise<OnboardingStatus>;
  });

/** Three things a hotel worries about before handing over its bank details. */
const PROMISES = ["You're the seller, guests pay you", "Payouts on your own schedule", "We never hold your money"] as const;

export function PaymentsStep({
  progress,
  initialStatus,
  signerName,
}: {
  progress: OnboardingProgress;
  /** Null when Stripe didn't answer the server; the browser asks again. */
  initialStatus: OnboardingStatus | null;
  /** Who was asked to accept the agreement, while they haven't yet. */
  signerName: string | null;
}) {
  const router = useRouter();
  const { data: status, mutate } = useSWR<OnboardingStatus>(STATUS_ENDPOINT, fetchStatus, {
    fallbackData: initialStatus ?? undefined,
    // Ask again only while the answer can change without the host acting here.
    refreshInterval: (latest) => (!latest || paymentsView(latest).poll ? 5000 : 0),
    revalidateOnMount: !initialStatus,
  });
  const view = status ? paymentsView(status) : null;
  const kind = view?.kind;

  const [redirecting, setRedirecting] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  const [attempt, setAttempt] = useState(0);
  const completing = useRef(false);

  // Stripe has the details and the agreement is accepted: finish. The server
  // checks everything again and may still refuse; then say why, and let the
  // host try again. Keyed on the kind and the attempt only: a failure's own
  // re-render (the error) or a fresh status must not start another try; only
  // Try again (`attempt`) does.
  useEffect(() => {
    if (kind === "done") {
      router.replace("/dashboard");
      return;
    }
    if (kind !== "finishing" || completing.current) return;
    completing.current = true;
    completeOnboarding()
      .then((result) => {
        if (!result.ok) throw new Error(result.reason);
        router.replace("/dashboard");
      })
      .catch(async (err: unknown) => {
        completing.current = false;
        // Something may have opened again meanwhile, like an agreement announced just now: then that shows.
        const latest = await mutate().catch(() => undefined);
        if (latest && paymentsView(latest).kind !== "finishing") return;
        const reason = err instanceof Error ? err.message : "";
        setError(
          <>
            {completionErrorMessage(reason)}{" "}
            {reason === "account-taken" || reason === "wrong-owner" ? (
              <a href={SUPPORT_MAILTO} className="underline underline-offset-4">
                Email support
              </a>
            ) : null}
          </>,
        );
      });
  }, [kind, router, attempt, mutate]);

  async function goToStripe() {
    setError(null);
    setRedirecting(true);
    try {
      // Idempotent: an account made earlier (in this flow or the old one) is reused.
      await provisionStripeAccount();
      const res = await fetch("/api/stripe/account-link", { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !body.url) throw new Error(body.error ?? "Stripe didn't answer. Try again in a moment.");
      window.location.href = body.url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Stripe didn't answer. Try again in a moment.");
      setRedirecting(false);
    }
  }

  let action: ReactNode;
  switch (view?.kind) {
    case undefined:
      action = <InlineLoader label="Asking Stripe" className="justify-start py-2" />;
      break;
    case "connect":
      action = (
        <>
          <Button size="lg" onClick={goToStripe} disabled={redirecting}>
            {redirecting ? "Opening Stripe…" : "Connect Stripe"}
          </Button>
          <p className="text-xs text-muted-foreground">New to Stripe? About 10 minutes.</p>
        </>
      );
      break;
    case "resume":
      action = (
        <>
          <p className="text-sm text-muted-foreground">Stripe still needs a few details from you.</p>
          <Button size="lg" onClick={goToStripe} disabled={redirecting}>
            {redirecting ? "Opening Stripe…" : "Continue with Stripe"}
          </Button>
        </>
      );
      break;
    case "finishing":
    case "done":
      action = error ? (
        <Button
          size="lg"
          variant="outline"
          onClick={() => {
            setError(null);
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </Button>
      ) : (
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          <InlineLoader label="Setting up your dashboard" size="sm" className="py-0" />
          Setting up your dashboard
        </div>
      );
      break;
    case "waiting-signer":
      action = (
        <p className="text-sm text-muted-foreground" role="status">
          Stripe has your details. You&apos;re done once {signerName ?? "the person you asked"} accepts the Host
          Agreement; this page moves on by itself.
        </p>
      );
      break;
    case "agreement-needed":
      action = (
        <>
          <p className="text-sm text-muted-foreground">Stripe has your details. Accept the Host Agreement to finish.</p>
          <Button asChild size="lg">
            <Link href={stepPath("agreement")}>Go to the agreement</Link>
          </Button>
        </>
      );
      break;
  }

  return (
    <OnboardingShell
      progress={status?.progress ?? progress}
      current="payments"
      wide
      bar={<StepBar wide back={stepPath("agreement")} />}
    >
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-x-18 lg:pt-6">
        <div className="grid content-start gap-8">
          <StepHeading title={STEP_HEADINGS.payments} subtitle={STEP_SUBTITLES.payments} />
          <ul className="grid gap-3.5 text-[15px]">
            {PROMISES.map((promise) => (
              <li key={promise} className="grid grid-cols-[24px_1fr] items-center gap-3">
                <span className="flex size-6 items-center justify-center rounded-full bg-surface-overlay text-state-positive">
                  <CheckIcon aria-hidden className="size-3.5" strokeWidth={2.5} />
                </span>
                {promise}
              </li>
            ))}
          </ul>
        </div>
        <div className="self-center lg:col-start-2 lg:row-span-2 lg:row-start-1">
          <PayoutReceipt />
        </div>
        <div className="grid content-start justify-items-start gap-3">
          {action}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </div>
      </div>
    </OnboardingShell>
  );
}
