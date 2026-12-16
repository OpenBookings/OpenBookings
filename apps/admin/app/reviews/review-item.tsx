"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import type { ReviewRuleId } from "@openbookings/pricing";
import { DangerousDialog } from "@/components/dangerous-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { adminEscalateItem, adminKeepItem, adminRemoveItem, adminRestoreItem } from "@/lib/moderation-actions";
import { KEEP_REASON_MAX, RULE_OPTIONS, type ItemView, type Rule, type Segment, type Tone } from "@/lib/moderation-view";
import { cn } from "@/lib/utils";
import { runAction } from "@/lib/run-action";

const TONE: Record<Tone, string> = {
  amber: "bg-amber-100 text-amber-900",
  red: "bg-red-100 text-red-900",
  grey: "bg-muted text-foreground/80",
  blue: "bg-blue-100 text-blue-900",
  green: "bg-emerald-100 text-emerald-900",
};

function Chip({ children, muted = false }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <span
      className={cn(
        "rounded-md border px-2 py-0.5 text-xs font-semibold",
        muted ? "border-border bg-muted text-muted-foreground" : "border-red-300 bg-red-50 text-red-800",
      )}
    >
      {children}
    </span>
  );
}

function Words({ segments }: { segments: Segment[] }) {
  return (
    <p className="max-w-[70ch] leading-relaxed whitespace-pre-line">
      {segments.map((s, i) =>
        s.flagged ? (
          <mark key={i} className="rounded-sm bg-amber-200 px-0.5 text-foreground">
            {s.text}
          </mark>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </p>
  );
}

function RuleChips({ rules, otherReasons = [], foundBy }: { rules: Rule[]; otherReasons?: string[]; foundBy?: string | null }) {
  if (rules.length + otherReasons.length === 0 && !foundBy) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {rules.map((r) => (
        <Chip key={r.id}>{r.title}</Chip>
      ))}
      {otherReasons.map((r) => (
        <Chip key={r} muted>
          {r}
        </Chip>
      ))}
      {foundBy ? <span className="self-center text-xs text-muted-foreground">{foundBy}</span> : null}
    </div>
  );
}

/**
 * One review or reply in the moderation queue. Keep publishes it as written
 * (not dangerous: no dialog; an optional reason goes on its audit row).
 * Remove asks for the rules it broke, a note to its author and a reason, then
 * a step-up of its own.
 */
export function ReviewItem({ view }: { view: ItemView }) {
  const [error, setError] = useState<string | null>(null);
  const [keeping, startKeep] = useTransition();
  const [removing, setRemoving] = useState(false);
  const [rules, setRules] = useState<ReviewRuleId[]>(view.actions?.remove.preselected ?? []);
  const [illegal, setIllegal] = useState(view.actions?.remove.preselectedIllegal ?? false);
  const [note, setNote] = useState("");
  const [keepReason, setKeepReason] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [escalating, setEscalating] = useState(false);
  const [escalationNote, setEscalationNote] = useState("");
  const [recording, startRecording] = useTransition();
  const [objection, setObjection] = useState("");

  const actions = view.actions;
  const ruleTitles = [
    ...(illegal ? ["Illegal content"] : []),
    ...RULE_OPTIONS.filter((r) => rules.includes(r.id)).map((r) => r.title),
  ];

  const keep = () =>
    startKeep(async () => {
      setError(null);
      const outcome = await runAction(() => adminKeepItem(view.item, view.version, keepReason.trim() || null));
      const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
      if (!result.ok) setError(result.error);
    });

  return (
    <article className={cn("flex flex-col rounded-lg border", view.badge?.tone === "grey" && "border-dashed")}>
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3.5">
        <span className="font-semibold">{view.kindLabel}</span>
        <span className="text-muted-foreground">
          {view.context.before}
          <Link href={`/bookings/${view.bookingId}`} className="font-mono underline">
            {view.bookingRef}
          </Link>
          {view.context.after}
        </span>
        {view.badge ? (
          <span className={cn("ml-auto rounded-full px-2.5 py-0.5 text-xs font-semibold", TONE[view.badge.tone])}>
            {view.badge.text}
          </span>
        ) : null}
      </div>

      <div className="flex flex-col gap-3 px-4 py-3.5">
        {view.explanation ? <p className="text-sm text-muted-foreground">{view.explanation}</p> : null}
        <RuleChips rules={view.rules} otherReasons={view.otherReasons} foundBy={view.foundBy} />

        {view.decision ? (
          <div className="grid gap-1.5 text-sm">
            <div className="flex flex-wrap gap-1.5">
              {view.decision.illegal ? <Chip>Illegal content</Chip> : null}
              <RuleChips rules={view.decision.rules} />
            </div>
            {view.decision.note ? <p>Note to the author: &ldquo;{view.decision.note}&rdquo;</p> : null}
            <p className="text-xs text-muted-foreground">
              {view.decision.label} by {view.decision.byline}
              {view.decision.trigger ? ` · ${view.decision.trigger}` : ""}
            </p>
          </div>
        ) : null}

        {view.text === null ? (
          <p className="text-sm text-muted-foreground italic">{view.textNote}</p>
        ) : view.liveText !== null ? (
          <>
            <p className="max-w-[70ch] leading-relaxed whitespace-pre-line">{view.liveText}</p>
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">As written</summary>
              <div className="mt-2">
                <Words segments={view.text} />
              </div>
            </details>
          </>
        ) : (
          <Words segments={view.text} />
        )}

        {view.escalated ? (
          <p className="text-sm font-semibold text-red-800">{view.escalated} · details in the audit log</p>
        ) : escalating ? (
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor={`escalation-${view.key}`} className="sr-only">
              Who you told, and their reference
            </Label>
            <Input
              id={`escalation-${view.key}`}
              value={escalationNote}
              onChange={(e) => setEscalationNote(e.target.value)}
              placeholder="Who you told, and their reference (see RUNBOOK.md)"
              maxLength={500}
              disabled={recording}
              className="h-9 min-w-64 flex-1"
            />
            <Button
              variant="outline"
              disabled={recording || escalationNote.trim().length < 5}
              onClick={() =>
                startRecording(async () => {
                  setError(null);
                  const outcome = await runAction(() => adminEscalateItem(view.item, escalationNote));
                  const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
                  if (!result.ok) setError(result.error);
                  else setEscalating(false);
                })
              }
            >
              Record
            </Button>
            <Button variant="ghost" disabled={recording} onClick={() => setEscalating(false)}>
              Cancel
            </Button>
          </div>
        ) : null}

        {view.reports.length > 0 ? (
          <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed">
            {view.reports.map((r, i) => (
              <li key={i}>
                <strong>{r.who}</strong>
                {r.name ? <> ({r.name})</> : null} reported it as <em>{r.rule}</em>
                {r.note ? (
                  <>
                    {r.illegal ? ", because: " : ": "}&ldquo;{r.note}&rdquo;
                  </>
                ) : null}
                {r.extra ? <span className="text-muted-foreground"> ({r.extra})</span> : null}
                {r.pageUrl ? (
                  <span className="text-muted-foreground">
                    {" "}
                    · on{" "}
                    <a href={r.pageUrl} target="_blank" rel="noreferrer" className="underline">
                      {r.pageUrl}
                    </a>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-xs text-muted-foreground/70">{view.footnote}</span>
          {!view.escalated && !escalating ? (
            <Button variant="link" size="sm" className="h-auto px-0 text-xs text-muted-foreground" onClick={() => setEscalating(true)}>
              Told the police…
            </Button>
          ) : null}
          {view.restore ? (
            <span className="ml-auto">
              <Button
                variant="outline"
                onClick={() => {
                  setError(null);
                  setRestoring(true);
                }}
              >
                Restore…
              </Button>
            </span>
          ) : null}
          {actions ? (
            <span className="ml-auto flex flex-wrap items-center gap-2">
              <Label htmlFor={`keep-reason-${view.key}`} className="sr-only">
                Reason (optional)
              </Label>
              <Input
                id={`keep-reason-${view.key}`}
                value={keepReason}
                onChange={(e) => setKeepReason(e.target.value)}
                placeholder="Reason (optional)"
                maxLength={KEEP_REASON_MAX}
                disabled={keeping}
                className="h-9 w-56"
              />
              <Button variant="outline" onClick={keep} disabled={keeping}>
                {actions.keepLabel}
              </Button>
              <Button
                variant="destructive"
                disabled={keeping}
                onClick={() => {
                  setError(null);
                  setRemoving(true);
                }}
              >
                {actions.removeLabel}
              </Button>
            </span>
          ) : null}
        </div>
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
      </div>

      {removing && actions ? (
        <DangerousDialog
          open
          onOpenChange={(open) => {
            if (!open) setRemoving(false);
          }}
          action="review.remove"
          targetId={view.item.id}
          summary={actions.remove.summary}
          form={{
            title: actions.remove.title,
            ready: (rules.length > 0 || illegal) && (!illegal || note.trim().length > 0),
            continueLabel: view.item.kind === "review" ? "Remove review" : "Remove reply",
            fields: (
              <>
                <fieldset className="grid gap-2">
                  <legend className="mb-1.5 text-sm font-semibold">Why is it removed?</legend>
                  {RULE_OPTIONS.map((r) => (
                    <div key={r.id} className="flex items-center gap-2">
                      <Checkbox
                        id={`rule-${view.key}-${r.id}`}
                        checked={rules.includes(r.id)}
                        onCheckedChange={(checked) =>
                          setRules((now) => (checked === true ? [...now, r.id] : now.filter((id) => id !== r.id)))
                        }
                      />
                      <Label htmlFor={`rule-${view.key}-${r.id}`} className="font-normal">
                        {r.title}
                      </Label>
                    </div>
                  ))}
                  <div className="flex items-center gap-2 border-t pt-2">
                    <Checkbox id={`illegal-${view.key}`} checked={illegal} onCheckedChange={(checked) => setIllegal(checked === true)} />
                    <Label htmlFor={`illegal-${view.key}`} className="font-normal">
                      Illegal content: it breaks the law (say which, and why, in the note)
                    </Label>
                  </div>
                  {rules.length === 0 && !illegal ? <p className="text-xs text-muted-foreground">Pick at least one.</p> : null}
                </fieldset>
                <div className="grid gap-2">
                  <Label htmlFor={`note-${view.key}`}>
                    {actions.remove.noteLabel}{" "}
                    <span className="font-normal text-muted-foreground">
                      ({illegal ? "required: the law and why it applies; shown to the author" : actions.remove.noteHint})
                    </span>
                  </Label>
                  <Textarea id={`note-${view.key}`} value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} />
                </div>
              </>
            ),
          }}
          stepUpSummary={`${actions.remove.removing} for: ${ruleTitles.join(", ")}.`}
          confirmLabel="Confirm and remove"
          onConfirm={async (reason, stepUpToken) => {
            const answer = await adminRemoveItem(
              { item: view.item, version: view.version, rules, illegal, note: note.trim() || null },
              { reason, stepUpToken },
            );
            if (!answer.ok) return answer.message;
            // Refused by the item's own state (decided, changed, gone): shown on the card.
            if (!answer.value.ok) setError(answer.value.error);
            return null;
          }}
        />
      ) : null}
      {restoring && view.restore ? (
        <DangerousDialog
          open
          onOpenChange={(open) => {
            if (!open) setRestoring(false);
          }}
          action="review.restore"
          targetId={view.item.id}
          summary={view.restore.summary}
          form={{
            title: view.restore.title,
            ready: objection.trim().length >= 5,
            continueLabel: view.item.kind === "review" ? "Restore review" : "Restore reply",
            fields: (
              <div className="grid gap-2">
                <Label htmlFor={`objection-${view.key}`}>
                  The objection{" "}
                  <span className="font-normal text-muted-foreground">(required: what the author said, and why it changes the decision)</span>
                </Label>
                <Textarea
                  id={`objection-${view.key}`}
                  value={objection}
                  onChange={(e) => setObjection(e.target.value)}
                  rows={3}
                  maxLength={2000}
                />
              </div>
            ),
          }}
          stepUpSummary={`${view.restore.restoring}.`}
          confirmLabel="Confirm and restore"
          onConfirm={async (reason, stepUpToken) => {
            const answer = await adminRestoreItem({ item: view.item, objection: objection.trim() }, { reason, stepUpToken });
            if (!answer.ok) return answer.message;
            if (!answer.value.ok) setError(answer.value.error);
            return null;
          }}
        />
      ) : null}
    </article>
  );
}
