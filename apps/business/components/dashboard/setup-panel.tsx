"use client";

import { SUPPORT_EMAIL } from "@openbookings/site-config";
import { Check, ChevronRight, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import posthog from "posthog-js";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { AttentionAlert } from "@/components/dashboard/attention-alert";
import { InlineLoader } from "@/components/dashboard/inline-loader";
import { SectionLabel } from "@/components/dashboard/page-header";
import { AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";
import { goLive } from "@/lib/go-live/actions";
import { stillNeeded, type ChecklistRow, type GoLiveBlocker, type StripeState } from "@/lib/go-live/checklist";
import { cn } from "@/lib/utils";
import { runAction } from "@/lib/run-action";

const SUPPORT_MAILTO = `mailto:${SUPPORT_EMAIL}`;

/** What the Overview passes down: GoLiveState without the server-only bits. */
export type SetupPanelData = {
  propertyId: string;
  hotelName: string;
  rows: ChecklistRow[];
  progress: { done: number; total: number };
  stripe: StripeState;
  blockers: GoLiveBlocker[];
};

type StripeView = {
  label: string;
  tone: StatusTone;
  note: string | null;
  action: "continue" | "support" | "check-again" | null;
};

/** The Stripe block's words for each state (Part D's three, plus no account and "couldn't ask"). */
export function stripeView(state: StripeState): StripeView {
  switch (state) {
    case "connected":
      return { label: "Connected", tone: "positive", note: null, action: null };
    case "under-review":
      return {
        label: "Stripe is checking",
        tone: "attention",
        note: "Stripe is reviewing your details. Nothing to do; this usually takes a day or two.",
        action: null,
      };
    case "needs-details":
      return { label: "More details needed", tone: "attention", note: "Stripe needs a few more details from you.", action: "continue" };
    case "no-account":
      return { label: "Not connected", tone: "attention", note: "This hotel has no Stripe account yet.", action: "support" };
    case "unknown":
      return { label: "Couldn't check", tone: "neutral", note: "Stripe didn't answer in time.", action: "check-again" };
  }
}

/**
 * The Overview's setup card (screen F), shown until the hotel is live: the
 * checklist on the left, Go live and the Stripe state on the right. On a
 * phone it is the whole Overview, stacked, with Go live in a bar at the
 * bottom (screen G). Mint marks done, nothing else.
 */
export function SetupPanel({
  data,
  canGoLive,
  hairline,
}: {
  data: SetupPanelData;
  /** The user may publish this hotel (edit access). */
  canGoLive: boolean;
  /** The view's one spectrum hairline, unless another strip already has it. */
  hairline: boolean;
}) {
  const { rows, progress, blockers } = data;
  const nextId = rows.find((r) => !r.done)?.id;
  const ready = blockers.length === 0;
  const percent = Math.round((progress.done / progress.total) * 100);

  return (
    <>
      <Card className="relative gap-0 overflow-hidden py-0 md:grid md:grid-cols-[minmax(0,1fr)_280px]">
        {hairline ? <div aria-hidden className="spectrum-hairline absolute inset-x-[8%] top-0" /> : null}

        <div className="flex min-w-0 flex-col gap-5 p-5 md:border-r md:px-8 md:py-7">
          <div className="flex flex-col gap-1.5">
            <h2 className="font-serif text-[28px] leading-[1.1] md:hidden">Get ready for guests</h2>
            <h2 className="hidden font-semibold text-lg md:block">Get {data.hotelName} ready for guests</h2>
            <p className="text-muted-foreground text-sm">
              Guests can&apos;t find your hotel until you go live. Do these in any order.
            </p>
          </div>

          <div className="flex flex-col gap-2">
            <div
              role="progressbar"
              aria-label="Setup progress"
              aria-valuemin={0}
              aria-valuemax={progress.total}
              aria-valuenow={progress.done}
              className="h-1.5 overflow-hidden rounded-full bg-accent"
            >
              <div className="h-full rounded-full bg-state-positive" style={{ width: `${percent}%` }} />
            </div>
            <p className="flex items-center gap-1.5 text-muted-foreground text-sm">
              <Check aria-hidden className="size-3.5 text-state-positive" />
              <span className="hidden md:inline">Company, hotel, agreement and payments are done ·</span>
              <span>
                {progress.done} of {progress.total}
                <span className="md:hidden"> done</span>
              </span>
            </p>
          </div>

          <ul className="divide-y overflow-hidden rounded-xl border">
            {rows.map((row) => (
              <li key={row.id}>
                <Link
                  href={row.href}
                  data-next={row.id === nextId ? "true" : undefined}
                  className="grid grid-cols-[20px_minmax(0,1fr)_14px] items-center gap-3.5 px-4 py-3 text-sm outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring data-next:bg-accent md:grid-cols-[20px_minmax(0,1fr)_auto_14px]"
                >
                  <StatusCircle done={row.done} optional={!row.required} />
                  <span className="min-w-0">
                    <span className={cn("flex items-center gap-2", row.done && "text-muted-foreground")}>
                      {row.title}
                      {!row.required ? (
                        <span className="rounded-full bg-accent px-2 py-0.5 text-muted-foreground text-xs">Optional</span>
                      ) : null}
                    </span>
                    {row.hint ? (
                      <span className="block text-muted-foreground text-xs max-md:hidden">{row.hint}</span>
                    ) : null}
                  </span>
                  <span className="text-muted-foreground text-xs max-md:hidden">{row.minutes} min</span>
                  <ChevronRight aria-hidden className="size-3.5 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-col gap-3.5 border-t p-5 md:border-t-0 md:px-7 md:py-7">
          <SectionLabel>Go live</SectionLabel>
          <p className="text-muted-foreground text-sm">
            When the required items are done, your hotel appears in search and guests can book.
          </p>
          <div className="max-md:hidden">
            <GoLiveButton data={data} enabled={ready && canGoLive} />
          </div>
          {!ready ? <p className="text-muted-foreground text-xs">{stillNeeded(blockers)}</p> : null}
          {ready && !canGoLive ? (
            <p className="text-muted-foreground text-xs">An owner or admin can take your hotel live.</p>
          ) : null}
          <div className="mt-1 flex flex-col gap-2 border-t pt-3.5">
            <SectionLabel>Stripe</SectionLabel>
            <StripeBlock state={data.stripe} />
          </div>
        </div>
      </Card>

      {/* Phones: Go live stays in reach at the bottom of the screen. */}
      <div className="sticky bottom-0 z-10 -mx-4 border-t bg-background p-4 md:hidden">
        <GoLiveButton data={data} enabled={ready && canGoLive} />
      </div>
    </>
  );
}

function StatusCircle({ done, optional }: { done: boolean; optional: boolean }) {
  if (done) {
    return (
      <span data-done="true" className="grid size-[18px] place-items-center rounded-full bg-state-positive">
        <Check aria-hidden className="size-3 text-background" strokeWidth={3} />
        <span className="sr-only">Done</span>
      </span>
    );
  }
  return (
    <span
      className={cn("size-[18px] rounded-full border-[1.5px] border-muted-foreground", optional && "border-dashed")}
    >
      <span className="sr-only">To do</span>
    </span>
  );
}

function GoLiveButton({ data, enabled }: { data: SetupPanelData; enabled: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function submit() {
    startTransition(async () => {
      const outcome = await runAction(() => goLive(data.propertyId));
      const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
      if (result.ok) {
        posthog.capture("property_went_live");
        toast.success(`${data.hotelName} is live`, { description: "Guests can find and book it now." });
      } else {
        toast.error("Not live yet", { description: result.error });
      }
      router.refresh();
    });
  }

  return (
    <Button className="w-full" disabled={!enabled || pending} onClick={submit}>
      {pending ? "Going live…" : "Go live"}
    </Button>
  );
}

function StripeBlock({ state }: { state: StripeState }) {
  const router = useRouter();
  const [checking, startCheck] = useTransition();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const view = stripeView(state);

  async function continueWithStripe() {
    setError(null);
    setOpening(true);
    try {
      const res = await fetch("/api/stripe/account-link", { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !body.url) throw new Error(body.error ?? "Stripe didn't answer. Try again in a moment.");
      window.location.href = body.url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Stripe didn't answer. Try again in a moment.");
      setOpening(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-2 text-sm">
      {checking ? (
        <InlineLoader label="Asking Stripe" size="sm" className="justify-start" />
      ) : (
        <StatusBadge tone={view.tone}>{view.label}</StatusBadge>
      )}
      {view.note ? <p className="text-muted-foreground text-xs">{view.note}</p> : null}
      {view.action === "continue" ? (
        <Button variant="outline" size="sm" onClick={continueWithStripe} disabled={opening}>
          {opening ? "Opening Stripe…" : "Continue with Stripe"}
        </Button>
      ) : null}
      {view.action === "check-again" ? (
        <Button variant="outline" size="sm" onClick={() => startCheck(() => router.refresh())} disabled={checking}>
          Check again
        </Button>
      ) : null}
      {view.action === "support" ? (
        <a href={SUPPORT_MAILTO} className="text-xs underline underline-offset-4">
          Email support
        </a>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Q5/P13: a live hotel whose company has no TIN/RSIN, registration number or
 * registered address on file, or (`check`) whose registration, tax or VAT
 * number fails the current rules for its country. It doesn't block anything (the hotel is live already); DAC7
 * reporting still needs the details.
 */
export function CompanyDetailsNotice({ check = false }: { check?: boolean }) {
  return (
    <AttentionAlert>
      <TriangleAlert aria-hidden />
      <AlertTitle>{check ? "Check company details" : "Complete company details"}</AlertTitle>
      <AlertDescription>
        <p>
          {check
            ? "Your company's registration, tax or VAT number doesn't fit your country's rules."
            : "Some of your company's details are missing: the registration number, tax number or registered address."}{" "}
          <Link href="/dashboard/finance/billing#billing-details" className="text-foreground underline underline-offset-4">
            {check ? "Check them in Billing" : "Add them in Billing"}
          </Link>
        </p>
      </AlertDescription>
    </AttentionAlert>
  );
}
