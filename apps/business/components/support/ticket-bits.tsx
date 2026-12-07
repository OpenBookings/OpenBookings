"use client";

import { StatusBadge } from "@/components/ui/status-badge";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "@/lib/format";
import { shortBookingRef } from "@/lib/support/references";
import { lastMessagePrefix, type LastMessageSender } from "@/lib/support/copy";
import { statusLabel, type TicketStatus } from "@/lib/support/status";
import { AiMarker } from "./ai-marker";

/** Status always carries its label: never colour alone. */
export function TicketStatusBadge({
  status,
  assistantEnabled,
  className,
}: {
  status: TicketStatus;
  assistantEnabled: boolean;
  className?: string;
}) {
  return (
    <StatusBadge tone={status === "resolved" ? "positive" : "neutral"} className={className}>
      {statusLabel(status, assistantEnabled)}
    </StatusBadge>
  );
}

/**
 * A ticket's last message in a list, with who wrote it: an AI reply is
 * marked as the AI assistant here too, not only inside the chat.
 */
export function LastMessage({ preview, sender }: { preview: string; sender: LastMessageSender | null }) {
  const prefix = lastMessagePrefix(sender);
  return (
    <p className="truncate text-xs text-muted-foreground" title={prefix ? `${prefix}: ${preview}` : preview}>
      {sender === "agent_bot" ? (
        <AiMarker label={`${prefix}:`} className="mr-1 align-[-1px] text-foreground/80" />
      ) : prefix ? (
        <span className="text-foreground/80">{prefix}: </span>
      ) : null}
      {preview}
    </p>
  );
}

export function UnreadDot({ unread, className }: { unread: boolean; className?: string }) {
  if (!unread) return <span aria-hidden className={cn("size-2 shrink-0", className)} />;
  return (
    <span className={cn("relative flex size-2 shrink-0", className)}>
      <span aria-hidden className="size-2 rounded-full bg-destructive" />
      <span className="sr-only">unread</span>
    </span>
  );
}

/**
 * The placeholder booking reference: `#0a1b2c3d`, with the full UUID right
 * under it (`stacked`) or on hover.
 */
export function BookingRef({ bookingId, stacked = false }: { bookingId: string; stacked?: boolean }) {
  if (stacked) {
    return (
      <span className="flex min-w-0 flex-col">
        <span className="font-medium">Booking {shortBookingRef(bookingId)}</span>
        <span className="truncate font-mono text-[11px] text-muted-foreground">{bookingId}</span>
      </span>
    );
  }
  return (
    <span title={bookingId} className="font-medium">
      Booking {shortBookingRef(bookingId)}
    </span>
  );
}

/** Relative time with the full timestamp on hover. */
export function RelativeTime({ iso, className }: { iso: string; className?: string }) {
  const date = new Date(iso);
  const full = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(date);
  return (
    <HoverCard openDelay={300}>
      <HoverCardTrigger asChild>
        <time dateTime={iso} className={cn("cursor-default whitespace-nowrap tabular-nums", className)}>
          {formatRelativeTime(date)}
        </time>
      </HoverCardTrigger>
      <HoverCardContent className="w-auto px-3 py-1.5 text-xs">{full}</HoverCardContent>
    </HoverCard>
  );
}
