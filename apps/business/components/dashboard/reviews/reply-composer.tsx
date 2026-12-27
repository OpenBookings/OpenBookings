"use client";

import { BRAND_NAME } from "@openbookings/site-config";
import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { CircleCheck, Flag, Globe, MessageSquareLock, type LucideIcon } from "lucide-react";
import { REPLY_BODY_MAX } from "@openbookings/pricing";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { replyToReview, skipReviewReply, type ReplyActionResult } from "@/lib/reviews/actions";
import { lastHandling, needsReply, type HostReview } from "@/lib/reviews/shape";
import { ReportDialog } from "./report-dialog";
import { runAction } from "@/lib/run-action";

type Mode = "public" | "private";

const DONE: Record<Exclude<ReplyActionResult, { ok: false }>["status"], string> = {
  published: "Reply published",
  pending: "Reply held for a check",
  sent: "Message sent",
};

/** The text box, its counter and the error line. Shared by new replies and edits. */
export function ReplyField({
  id,
  value,
  onChange,
  placeholder,
  error,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  error: string | null;
}) {
  return (
    <>
      <Textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={4}
        maxLength={REPLY_BODY_MAX}
        // The dock sits outside the panel's scroll area: a capped field keeps Send in reach.
        className="max-h-60 resize-y"
      />
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </>
  );
}

export function counter(text: string) {
  return `${text.trim().length.toLocaleString("en-GB")} / ${REPLY_BODY_MAX.toLocaleString("en-GB")}`;
}

/**
 * One way to answer a review: an icon tile with a short label, its colour as
 * a tint (like the overview's KPI tiles), and what it does in a tooltip. A
 * tile that can't be used now stays in place, dimmed, and its tooltip says why.
 */
function ActionTile({
  icon: Icon,
  label,
  tip,
  tone,
  pressed,
  unavailable,
  onClick,
  className,
}: {
  icon: LucideIcon;
  label: string;
  tip: string;
  tone: string;
  pressed?: boolean;
  unavailable?: boolean;
  onClick: () => void;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-pressed={pressed}
          aria-disabled={unavailable || undefined}
          onClick={unavailable ? undefined : onClick}
          className={cn(
            "group/tile flex min-w-0 flex-col items-center gap-2 rounded-lg border border-input bg-background px-1.5 pt-3 pb-2.5 text-center text-xs font-medium transition outline-none",
            "hover:-translate-y-px hover:border-[color-mix(in_oklch,var(--tone)_45%,transparent)] focus-visible:ring-2 focus-visible:ring-ring",
            "aria-pressed:border-[color-mix(in_oklch,var(--tone)_55%,transparent)] aria-pressed:bg-[color-mix(in_oklch,var(--tone)_7%,var(--background))]",
            "aria-disabled:cursor-not-allowed aria-disabled:opacity-45 aria-disabled:hover:translate-y-0 aria-disabled:hover:border-input",
            tone,
            className,
          )}
        >
          <span
            aria-hidden
            className="grid size-10 place-items-center rounded-lg border border-[color-mix(in_oklch,var(--tone)_30%,transparent)] bg-[color-mix(in_oklch,var(--tone)_14%,transparent)] text-[color-mix(in_oklch,var(--tone)_90%,white)] transition-shadow group-hover/tile:shadow-[0_0_18px_color-mix(in_oklch,var(--tone)_35%,transparent)] group-aria-disabled/tile:shadow-none"
          >
            <Icon className="size-5" />
          </span>
          <span className="w-full text-balance leading-tight">{label}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={6} className="max-w-64 text-left text-pretty">
        <p className="font-semibold">{label}</p>
        <p>{tip}</p>
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The bottom of an open review: four ways to answer it in one row (public
 * reply, private message, no reply needed, report), then the text box for
 * the reply the host picked. Nothing is preselected. Public is only possible
 * when it's the host's turn in the thread.
 */
export function ReplyDock({ review }: { review: HostReview }) {
  const name = review.authorName;
  const canPublic = review.nextRole === "host";
  const published = review.status === "published";
  const waiting = needsReply(review);
  const handled = waiting ? null : lastHandling(review);
  const skipped = handled === "skip";
  const canReport = published && review.report !== "open";
  const [mode, setMode] = React.useState<Mode | null>(null);
  const [reporting, setReporting] = React.useState(false);
  const [text, setText] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const fieldId = `reply-${review.id}`;

  const markSkipped = (value: boolean) =>
    startTransition(async () => {
      const outcome = await runAction(() => skipReviewReply(review.id, value));
      const result = outcome.ok ? outcome.value : ({ ok: false, message: outcome.message } as const);
      if (!result.ok) toast.error(result.message);
      else toast.success(value ? "Marked as no reply needed" : "Back in To reply");
    });

  const submit = () => {
    if (!mode) return;
    setError(null);
    startTransition(async () => {
      const outcome = await runAction(() => replyToReview(review.id, { mode, body: text }));
      const result = outcome.ok ? outcome.value : ({ ok: false, message: outcome.message } as const);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      toast.success(DONE[result.status]);
      setText("");
      setMode(null);
    });
  };

  if (mode !== null) {
    const isPublic = mode === "public";
    const Icon = isPublic ? Globe : MessageSquareLock;
    const helper = isPublic
      ? `${review.status === "pending" ? "Goes live together with the review. " : ""}${
          review.threadLength === 2 ? "This is the last reply in the thread. " : ""
        }You can edit it later.`
      : "Goes to the booking's conversation in Messages, with the review attached.";
    return (
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <label htmlFor={fieldId} className="flex items-center gap-2">
            <Icon aria-hidden className="size-4 text-muted-foreground" />
            <span className="font-semibold">{isPublic ? "Public reply" : "Private message"}</span>
            <span className="text-muted-foreground">
              · {isPublic ? `signed ${review.propertyName}` : `to ${name} in Messages`}
            </span>
          </label>
          <Button
            type="button"
            variant="link"
            onClick={() => setMode(null)}
            className="h-auto p-0 font-normal text-muted-foreground underline underline-offset-2 hover:text-foreground"
          >
            Change
          </Button>
        </div>
        <ReplyField
          id={fieldId}
          value={text}
          onChange={setText}
          placeholder={
            isPublic
              ? review.score < 7
                ? `Thank ${name} and say what you're doing about it…`
                : `Thank ${name}…`
              : `Write to ${name}…`
          }
          error={error}
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 basis-52">
            {helper} <span className="tabular-nums">{counter(text)}</span>
          </span>
          <Button onClick={submit} disabled={pending || text.trim().length === 0}>
            {isPublic ? "Publish reply" : "Send message"}
          </Button>
        </div>
      </div>
    );
  }

  const publicTip = canPublic
    ? `Shows under ${name}'s review on your property page, signed ${review.propertyName}.`
    : review.nextRole === null
      ? "This thread is closed. Carry on in Messages."
      : `It's ${name}'s turn to answer in the thread.`;
  const skipTip = !published
    ? "You can mark it once it's published."
    : skipped
      ? "Click to put it back in To reply."
      : waiting
        ? "Takes it off To reply without sending anything. You can still reply later."
        : "Already handled.";
  const reportTip = canReport
    ? `Ask ${BRAND_NAME} to check it against the review rules. It stays on your page while we check.`
    : review.report === "open"
      ? "You reported it. We're checking it and will email you the outcome."
      : "You can report it once it's published.";

  return (
    <div className="flex flex-col gap-2.5">
      {handled ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <CircleCheck aria-hidden className="size-4 shrink-0 text-state-positive" />
          {handled === "public" ? (
            <span>You replied publicly.</span>
          ) : handled === "private" ? (
            <span>
              You replied privately in Messages.{" "}
              <Link href="/dashboard/bookings/messages" className="underline underline-offset-2 hover:text-foreground">
                Open conversation
              </Link>
            </span>
          ) : (
            <span>
              Marked as no reply needed.{" "}
              <button
                type="button"
                disabled={pending}
                onClick={() => markSkipped(false)}
                className="underline underline-offset-2 hover:text-foreground"
              >
                Undo
              </button>
            </span>
          )}
        </p>
      ) : null}

      <TooltipProvider delayDuration={250}>
        <div className="grid grid-cols-[1fr_1fr_1fr_1px_auto] gap-2">
          <ActionTile
            icon={Globe}
            label="Public reply"
            tip={publicTip}
            tone="[--tone:var(--state-onsite)]"
            pressed={handled === "public"}
            unavailable={!canPublic}
            onClick={() => setMode("public")}
          />
          <ActionTile
            icon={MessageSquareLock}
            label="Private message"
            tip={`Sends a message to ${name} in Messages, with the review attached. Nobody else sees it.`}
            tone="[--tone:var(--state-positive)]"
            pressed={handled === "private"}
            onClick={() => setMode("private")}
          />
          <ActionTile
            icon={CircleCheck}
            label="No reply needed"
            tip={skipTip}
            tone="[--tone:var(--spectrum-lemon)]"
            pressed={skipped}
            unavailable={!published || pending || (!waiting && !skipped)}
            onClick={() => markSkipped(!skipped)}
          />
          <span aria-hidden className="my-1.5 bg-border" />
          <ActionTile
            icon={Flag}
            label="Report"
            tip={reportTip}
            tone="[--tone:var(--state-neutral)] hover:[--tone:var(--state-stopped)]"
            unavailable={!canReport}
            onClick={() => setReporting(true)}
            className="px-3"
          />
        </div>
      </TooltipProvider>

      {canReport ? <ReportDialog target={{ kind: "review", id: review.id }} open={reporting} onOpenChange={setReporting} /> : null}
    </div>
  );
}
