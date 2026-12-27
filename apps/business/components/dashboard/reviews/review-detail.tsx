"use client";

import { BRAND_NAME, SUPPORT_EMAIL } from "@openbookings/site-config";
import * as React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { TriangleAlertIcon, X } from "lucide-react";
import { reviewBand } from "@openbookings/pricing";
import type { ReviewReply } from "@openbookings/db/reviews";
import { AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { StatusBadge, type StatusTone } from "@/components/ui/status-badge";
import { AttentionAlert } from "@/components/dashboard/attention-alert";
import { runAction } from "@/lib/run-action";
import { cn } from "@/lib/utils";
import { deleteReviewReply, editReviewReply } from "@/lib/reviews/actions";
import type { HostReportStatus, HostReview } from "@/lib/reviews/shape";
import { hostReplyNotice, type HostReplyNotice } from "@/lib/reviews/reply-notice";
import { countryName, RULES_PAGE, SCORE_CHIP, stayMonthLabel } from "./labels";
import { counter, ReplyDock, ReplyField } from "./reply-composer";
import { ReportDialog } from "./report-dialog";

/** The property's report on a review, as the pill and the line under the text say it. */
const REPORT: Record<HostReportStatus, { pill: string; tone: StatusTone; line: string }> = {
  open: {
    pill: "Reported · being checked",
    tone: "attention",
    line: "Still visible on your page while we check it. You'll hear the outcome by email.",
  },
  upheld: {
    pill: "Report upheld: removed",
    tone: "stopped",
    line: "We removed it for breaking our review rules. It's no longer on your page.",
  },
  dismissed: {
    pill: "Report not upheld",
    tone: "neutral",
    line: "We checked it against our review rules and kept it. You can report it again if something new comes up.",
  },
};

export function ReviewDetail({
  review,
  showProperty = false,
  onClose,
}: {
  review: HostReview;
  showProperty?: boolean;
  onClose?: () => void;
}) {
  const lastId = review.replies.at(-1)?.id ?? null;
  const report = review.report ? REPORT[review.report] : null;
  const country = review.authorCountry ? countryName(review.authorCountry) : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border">
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="flex flex-wrap items-start gap-x-4 gap-y-2.5">
          <span className={cn(SCORE_CHIP, "h-12 min-w-13 px-2 text-xl")}>{review.score}</span>
          <div className="min-w-0 flex-1 basis-44">
            <div className="text-base font-semibold">
              {reviewBand(review.score).label} · {review.authorName}
              {country ? `, ${country}` : ""}
            </div>
            <div className="text-xs text-muted-foreground">
              Stayed {stayMonthLabel(review.stayMonth)}
              {review.roomLabel ? ` · ${review.roomLabel}` : ""} · Verified stay
              {showProperty ? ` · ${review.propertyName}` : ""}
            </div>
          </div>
          {report ? <StatusBadge tone={report.tone}>{report.pill}</StatusBadge> : null}
          {onClose ? (
            <Button variant="ghost" size="icon" className="-mt-1 -mr-2" onClick={onClose} aria-label="Close review">
              <X />
            </Button>
          ) : null}
          <Button variant="outline" size="sm" className={onClose ? "order-last" : undefined} asChild>
            <Link href={`/dashboard/bookings/reservations?id=${review.bookingId}`}>View reservation</Link>
          </Button>
        </div>

        <div className="flex flex-col gap-2">
          {review.body ? (
            <p className="max-w-prose text-base leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">{review.body}</p>
          ) : (
            <p className="text-sm text-muted-foreground">{review.authorName} gave a score without writing a review.</p>
          )}
          {report ? <p className="text-xs text-muted-foreground">{report.line}</p> : null}
        </div>

        {review.status === "pending" ? (
          <AttentionAlert role="status">
            <TriangleAlertIcon />
            <AlertDescription className="text-foreground">
              Being checked by {BRAND_NAME}. Our automated check held this review for a person; it isn&apos;t public
              yet, and the parts it flagged show as [removed].
            </AlertDescription>
          </AttentionAlert>
        ) : null}

        {review.replies.length > 0 ? (
          <div className="flex flex-col gap-3.5 border-t pt-5">
            {review.replies.map((reply) => (
              <ThreadReply key={reply.id} review={review} reply={reply} isLast={reply.id === lastId} />
            ))}
          </div>
        ) : null}

        {Object.entries(review.replyReports).some(([id, status]) => status === "upheld" && !review.replies.some((r) => r.id === id)) ? (
          <p className="text-xs text-muted-foreground">
            {review.authorName}&apos;s answer you reported was removed for breaking our review rules.
          </p>
        ) : null}
      </div>

      {/* A review removed on the property's report has no thread left to answer. */}
      {review.status === "removed" ? null : (
        <div className="border-t bg-card px-3 py-3 sm:px-4">
          <ReplyDock key={`${review.id}:${review.replies.length}`} review={review} />
        </div>
      )}
    </div>
  );
}

function ThreadReply({ review, reply, isLast }: { review: HostReview; reply: ReviewReply; isLast: boolean }) {
  const isHost = reply.role === "host";
  const [editing, setEditing] = React.useState(false);
  const [reporting, setReporting] = React.useState(false);
  const reportStatus = review.replyReports[reply.id] ?? null;
  const report = reportStatus ? REPORT[reportStatus] : null;
  // A guest's live answer on a live review; never the property's own replies.
  const canReport = !isHost && reply.status === "published" && review.status === "published" && reportStatus !== "open";
  // The property's own reply: held, removed, or published with parts removed.
  const notice = reply.moderation
    ? hostReplyNotice({ status: reply.status, moderation: reply.moderation, bookingId: review.bookingId, timeZone: review.timeZone, now: new Date() })
    : null;
  // A removed reply can't be edited, and stays in the thread (it keeps its turn).
  const removed = reply.status === "removed";
  // The server edits a reply only while its review is live or being checked; delete works either way.
  const canEdit = review.status === "published" || review.status === "pending";
  const [text, setText] = React.useState(reply.body);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, startTransition] = React.useTransition();
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);

  const save = () =>
    startTransition(async () => {
      setError(null);
      const outcome = await runAction(() => editReviewReply(reply.id, text));
      if (!outcome.ok) return setError(outcome.message);
      const result = outcome.value;
      if (!result.ok) return setError(result.message);
      toast.success(result.status === "pending" ? "Reply held for a check" : "Reply updated");
      setEditing(false);
    });

  const remove = () =>
    startTransition(async () => {
      const outcome = await runAction(() => deleteReviewReply(reply.id));
      setConfirmingDelete(false);
      if (!outcome.ok) return void toast.error("Reply not deleted", { description: outcome.message });
      const result = outcome.value;
      if (!result.ok) toast.error(result.message);
      else toast.success("Reply deleted");
    });

  return (
    <div className={cn("flex flex-col gap-1 border-l-2 pl-3.5", isHost ? "border-border" : "ml-4 border-primary/50")}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>
          <span className="font-semibold text-foreground">
            {isHost ? `Response from ${review.propertyName}` : `${review.authorName} answered`}
          </span>
          {reply.editedAt ? " · Edited" : ""}
          {reply.status === "pending" && !notice ? ` · Being checked by ${BRAND_NAME}` : ""}
        </span>
        {report ? <StatusBadge tone={report.tone}>{report.pill}</StatusBadge> : null}
        {notice ? <StatusBadge tone={notice.tone}>{notice.pill}</StatusBadge> : null}
        {canReport ? (
          <Button variant="ghost" size="xs" onClick={() => setReporting(true)}>
            Report…
          </Button>
        ) : null}
        {isHost && !editing && !removed ? (
          <span className="flex gap-1">
            {canEdit ? (
              <Button variant="ghost" size="xs" onClick={() => setEditing(true)} disabled={busy}>
                Edit
              </Button>
            ) : null}
            {isLast ? (
              <Button variant="ghost" size="xs" onClick={() => setConfirmingDelete(true)} disabled={busy}>
                Delete
              </Button>
            ) : null}
          </span>
        ) : null}
      </div>
      {editing ? (
        <div className="flex flex-col gap-2 pt-1">
          <ReplyField id={`edit-${reply.id}`} value={text} onChange={setText} placeholder="" error={error} />
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="tabular-nums">{counter(text)}</span>
            <span className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => (setEditing(false), setText(reply.body))} disabled={busy}>
                Cancel
              </Button>
              <Button size="sm" onClick={save} disabled={busy || text.trim().length === 0}>
                Save
              </Button>
            </span>
          </div>
        </div>
      ) : removed ? null : (
        <p className="text-sm leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">{reply.body}</p>
      )}
      {notice && !editing ? <ReplyNotice notice={notice} /> : null}
      {report ? <p className="text-xs text-muted-foreground">{report.line}</p> : null}
      {canReport ? <ReportDialog target={{ kind: "answer", id: reply.id }} open={reporting} onOpenChange={setReporting} /> : null}
      {isHost && isLast ? (
        <AlertDialog open={confirmingDelete} onOpenChange={(open) => !busy && setConfirmingDelete(open)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete your reply?</AlertDialogTitle>
              <AlertDialogDescription>
                {reply.status === "published"
                  ? "It's public on your page, so guests may already have read it. Deleting it can't be undone."
                  : "Deleting it can't be undone."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={(e) => {
                  // Stays open until the delete comes back.
                  e.preventDefault();
                  remove();
                }}
                disabled={busy}
              >
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </div>
  );
}

/**
 * What moderation did with the property's own reply, under it: compact, the
 * statement of reasons the texts promise (what, how it came up, automated
 * means, why, how to object).
 */
function ReplyNotice({ notice }: { notice: HostReplyNotice }) {
  const { statement } = notice;
  const [before, after] = statement.redress.split(SUPPORT_EMAIL);
  return (
    <div className="flex flex-col gap-1.5 pt-0.5 text-xs text-muted-foreground">
      <p>{notice.line}</p>
      <p className="font-medium text-foreground">{statement.restriction}</p>
      <p>
        <span className="font-medium text-foreground">How it came up:</span> {statement.facts}
      </p>
      <p>
        <span className="font-medium text-foreground">Automated means:</span> {statement.automation}
      </p>
      <p>
        {statement.ground}{" "}
        <a href={RULES_PAGE} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">
          Review rules
        </a>
      </p>
      {notice.rules.length > 0 ? (
        <ul className="list-disc space-y-0.5 pl-4">
          {notice.rules.map((rule) => (
            <li key={rule.title}>
              <span className="font-medium text-foreground">{rule.title}</span>: {rule.description}
            </li>
          ))}
        </ul>
      ) : null}
      {notice.note ? (
        <p className="rounded-md bg-muted/50 px-2.5 py-1.5">
          <span className="font-medium text-foreground">Note from our team:</span> {notice.note}
        </p>
      ) : null}
      {notice.written && notice.state === "removed" ? (
        <details className="rounded-md bg-muted/50 px-2.5 py-1.5">
          <summary className="cursor-pointer font-medium text-foreground">What you wrote (not public)</summary>
          <p className={cn("mt-1 whitespace-pre-line [overflow-wrap:anywhere]", notice.written.purged && "italic")}>{notice.written.text}</p>
        </details>
      ) : notice.written ? (
        <p className="rounded-md bg-muted/50 px-2.5 py-1.5 whitespace-pre-line [overflow-wrap:anywhere]">
          <span className="font-medium text-foreground">What you wrote:</span> {notice.written.text}
        </p>
      ) : null}
      <p>
        {before}
        <a href={notice.objection} className="underline underline-offset-2 hover:text-foreground">
          {SUPPORT_EMAIL}
        </a>
        {after}
      </p>
    </div>
  );
}
