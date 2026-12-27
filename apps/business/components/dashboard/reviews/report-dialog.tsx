"use client";

import { BRAND_NAME } from "@openbookings/site-config";
import * as React from "react";
import { toast } from "sonner";
import {
  ILLEGAL_CONTENT,
  ILLEGAL_CONTENT_LABEL,
  REPORT_EXPLANATION_MIN,
  REPORT_GOOD_FAITH_STATEMENT,
  REPORTER_NAME_MAX,
  REVIEW_RULE_IDS,
  REVIEW_RULES,
  type ReportReason,
} from "@openbookings/pricing";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { reportGuestAnswer, reportReview } from "@/lib/reviews/actions";
import { runAction } from "@/lib/run-action";
import { RULES_PAGE } from "./labels";

const NOTE_MAX = 1000;

/**
 * Report a review, or a guest's answer, against one rule (with an optional
 * note) or as illegal content (with an explanation of why), and confirm it is
 * accurate and complete: a notice under the EU Digital Services Act. A person
 * at OpenBookings decides; it stays on the page meanwhile.
 */
export function ReportDialog({
  target,
  open,
  onOpenChange,
}: {
  /** A review, or a guest's answer under one. */
  target: { kind: "review" | "answer"; id: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [rule, setRule] = React.useState<ReportReason | "">("");
  const [note, setNote] = React.useState("");
  const [goodFaith, setGoodFaith] = React.useState(false);
  // The member's account name until they change it; they may clear it.
  const { data: session } = authClient.useSession();
  const [name, setName] = React.useState<string | null>(null);
  const shownName = name ?? session?.user?.name ?? "";
  const illegal = rule === ILLEGAL_CONTENT;
  const ready = rule !== "" && goodFaith && (!illegal || note.trim().length >= REPORT_EXPLANATION_MIN);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, startTransition] = React.useTransition();

  const send = () =>
    startTransition(async () => {
      setError(null);
      const input = { rule, note, goodFaith, name: shownName };
      const outcome = await runAction(() =>
        target.kind === "review" ? reportReview(target.id, input) : reportGuestAnswer(target.id, input),
      );
      const result = outcome.ok ? outcome.value : ({ ok: false, message: outcome.message } as const);
      if (!result.ok) return setError(result.message);
      toast.success("Reported. We've emailed you a confirmation, and we'll email you the outcome.");
      onOpenChange(false);
    });

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{target.kind === "review" ? "Report this review" : "Report this answer"}</DialogTitle>
          <DialogDescription>
            A person at {BRAND_NAME} checks it against our{" "}
            <a
              href={RULES_PAGE}
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2 hover:text-foreground"
            >
              review rules
            </a>
            , and against the law if you report it as illegal. It stays on
            your page while we check. You can&apos;t remove reviews
            yourself, and a low score alone isn&apos;t a reason.
          </DialogDescription>
        </DialogHeader>

        <fieldset className="grid gap-2.5">
          <legend className="mb-2 text-sm font-semibold">
            What&apos;s wrong with it?
          </legend>
          <RadioGroup
            value={rule}
            onValueChange={(v) => setRule(v as ReportReason)}
            className="gap-2.5"
          >
            {REVIEW_RULE_IDS.map((id) => (
              <div key={id} className="flex items-center gap-2">
                <RadioGroupItem id={`report-${target.id}-${id}`} value={id} />
                <Label
                  htmlFor={`report-${target.id}-${id}`}
                  className="font-normal"
                >
                  {REVIEW_RULES[id].title}
                </Label>
              </div>
            ))}
            <div className="flex items-center gap-2">
              <RadioGroupItem id={`report-${target.id}-${ILLEGAL_CONTENT}`} value={ILLEGAL_CONTENT} />
              <Label htmlFor={`report-${target.id}-${ILLEGAL_CONTENT}`} className="font-normal">
                {ILLEGAL_CONTENT_LABEL.title}
              </Label>
            </div>
          </RadioGroup>
          {illegal ? (
            <p className="text-xs text-muted-foreground">{ILLEGAL_CONTENT_LABEL.description}</p>
          ) : null}
        </fieldset>

        <div className="grid gap-1.5">
          <Label htmlFor={`report-${target.id}-note`}>
            {illegal ? "Why is it illegal?" : "What should we know?"}{" "}
            <span className="font-normal text-muted-foreground">
              {illegal ? `(at least ${REPORT_EXPLANATION_MIN} characters)` : "(optional)"}
            </span>
          </Label>
          <Textarea
            id={`report-${target.id}-note`}
            rows={illegal ? 5 : 3}
            maxLength={NOTE_MAX}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor={`report-${target.id}-name`}>
            Your name{" "}
            <span className="font-normal text-muted-foreground">(optional)</span>
          </Label>
          <Input
            id={`report-${target.id}-name`}
            value={shownName}
            maxLength={REPORTER_NAME_MAX}
            onChange={(e) => setName(e.target.value)}
          />
        </div>

        <div className="flex items-start gap-2">
          <Checkbox
            id={`report-${target.id}-good-faith`}
            checked={goodFaith}
            onCheckedChange={(checked) => setGoodFaith(checked === true)}
            className="mt-0.5"
          />
          <Label htmlFor={`report-${target.id}-good-faith`} className="font-normal leading-snug">
            {REPORT_GOOD_FAITH_STATEMENT}
          </Label>
        </div>

        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button onClick={send} disabled={busy || !ready}>
            Send report
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
