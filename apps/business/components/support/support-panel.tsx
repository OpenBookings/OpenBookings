"use client";

import { BRAND_NAME } from "@openbookings/site-config";
import { ChevronDown, SquarePen, X } from "lucide-react";
import * as React from "react";
import { InlineLoader } from "@/components/dashboard/inline-loader";
import { Button } from "@/components/ui/button";
import {
  FloatingPanel,
  FloatingPanelClose,
  FloatingPanelContent,
  FloatingPanelDescription,
  FloatingPanelHeader,
  FloatingPanelTitle,
} from "@/components/ui/floating-panel";
import { findCategory } from "@/lib/support/categories";
import { nextTicketPage, ticketPage, TICKETS_PER_PAGE } from "@/lib/support/paging";
import type { TicketSummary } from "@/lib/support/types";
import { cn } from "@/lib/utils";
import { CategoryIcon, ComposeView, TopicsView } from "./new-ticket";
import { PanelChat } from "./panel-chat";
import { useSupport } from "./support-provider";
import { LastMessage, RelativeTime, UnreadDot } from "./ticket-bits";

function TicketRow({ ticket, resolved }: { ticket: TicketSummary; resolved?: boolean }) {
  const support = useSupport();
  return (
    <li>
      <button
        type="button"
        onClick={() => support.setView({ name: "chat", ticketId: ticket.id })}
        className="flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted/50"
      >
        <span
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted",
            resolved ? "text-muted-foreground" : "text-foreground",
          )}
        >
          <CategoryIcon id={ticket.category} className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <span
              className={cn("min-w-0 flex-1 truncate text-sm", resolved ? "text-muted-foreground" : "font-medium")}
              title={ticket.title}
            >
              {ticket.title}
            </span>
            <RelativeTime iso={ticket.lastActivityAt} className="shrink-0 text-[11px] text-muted-foreground" />
          </span>
          {!ticket.mine && ticket.openedBy ? (
            <span className="truncate text-xs text-muted-foreground">Opened by {ticket.openedBy.name}</span>
          ) : ticket.lastMessagePreview ? (
            <LastMessage preview={ticket.lastMessagePreview} sender={ticket.lastMessageSender} />
          ) : null}
        </span>
        <UnreadDot unread={ticket.unread} />
      </button>
    </li>
  );
}

function TicketList({
  id,
  title,
  tickets,
  resolved,
  moreOnServer = false,
  loadMore,
}: {
  id: string;
  title: string;
  tickets: TicketSummary[];
  resolved?: boolean;
  /** More tickets exist on the server than `tickets` holds. */
  moreOnServer?: boolean;
  /** Fetch at least `count` tickets. */
  loadMore?: (count: number) => Promise<void>;
}) {
  const [shown, setShown] = React.useState(TICKETS_PER_PAGE);
  const [loading, setLoading] = React.useState(false);
  const { rows, hasMore } = ticketPage(tickets, shown, moreOnServer);

  const showMore = async () => {
    const next = nextTicketPage(tickets.length, shown, moreOnServer);
    if (next.fetch !== null && loadMore) {
      setLoading(true);
      await loadMore(next.fetch).finally(() => setLoading(false));
    }
    setShown(next.shown);
  };

  return (
    <section aria-labelledby={id} className="flex flex-col gap-1.5">
      <h3 id={id} className="px-1 text-xs font-medium text-muted-foreground">
        {title}
      </h3>
      <ul className="flex flex-col divide-y overflow-hidden rounded-xl border">
        {rows.map((ticket) => (
          <TicketRow key={ticket.id} ticket={ticket} resolved={resolved} />
        ))}
      </ul>
      {hasMore ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={showMore}
          disabled={loading}
          aria-busy={loading}
          className="h-8 self-start rounded-lg px-2 text-xs text-muted-foreground"
        >
          <ChevronDown />
          {loading ? "Loading…" : "Show more"}
        </Button>
      ) : null}
    </section>
  );
}

/** Your tickets, open and resolved, with "New ticket" at the bottom. */
function PanelHome() {
  const support = useSupport();
  const { loadResolved, resolvedTickets, openTickets } = support;
  React.useEffect(() => {
    loadResolved();
  }, [loadResolved]);

  const empty = openTickets.length === 0 && resolvedTickets?.length === 0;
  return (
    <>
      <FloatingPanelHeader className="h-16 border-b-0 px-3">
        <FloatingPanelTitle className="pl-1 text-base">Support</FloatingPanelTitle>
        <FloatingPanelClose asChild>
          <Button variant="ghost" size="icon" aria-label="Close support" className="size-10 rounded-xl border bg-popover shadow-md hover:bg-accent">
            <X />
          </Button>
        </FloatingPanelClose>
      </FloatingPanelHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 pb-3">
        {openTickets.length > 0 ? (
          <TicketList
            id="support-open"
            title="Open"
            tickets={openTickets}
            moreOnServer={support.openMore}
            loadMore={support.loadOpen}
          />
        ) : null}
        {resolvedTickets === null && support.resolvedFailed ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-muted-foreground">
            <p role="alert">We couldn&apos;t load your resolved tickets.</p>
            <Button variant="outline" size="sm" onClick={() => void loadResolved()}>
              Try again
            </Button>
          </div>
        ) : resolvedTickets === null ? (
          <div className="flex justify-center py-6">
            <InlineLoader label="Loading tickets" size="sm" />
          </div>
        ) : resolvedTickets.length > 0 ? (
          <TicketList
            id="support-resolved"
            title="Resolved"
            tickets={resolvedTickets}
            resolved
            moreOnServer={support.resolvedMore}
            loadMore={loadResolved}
          />
        ) : null}
        {empty ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 px-4 text-center">
            <p className="text-sm font-medium">No tickets yet</p>
            <p className="text-xs text-muted-foreground">Questions about bookings, payouts or your listing? Start one below.</p>
          </div>
        ) : null}
      </div>
      <div className="shrink-0 p-3">
        <Button onClick={() => support.openIntake()} className="h-11 w-full rounded-xl">
          <SquarePen />
          New ticket
        </Button>
      </div>
    </>
  );
}

/**
 * The support panel, one surface for everything: your tickets, "What's it
 * about?", the message box, and the chat.
 */
export function SupportPanel() {
  const support = useSupport();
  const { view } = support;
  const composerRef = React.useRef<HTMLTextAreaElement | null>(null);
  const goHome = () => support.setView({ name: "home" });

  // Focus follows the view: the composer in a chat.
  React.useEffect(() => {
    if (!support.open) return;
    const target = view.name === "chat" ? composerRef.current : null;
    const frame = requestAnimationFrame(() => target?.focus());
    return () => cancelAnimationFrame(frame);
  }, [support.open, view]);

  return (
    <FloatingPanel open={support.open} onOpenChange={(open) => (open ? support.openPanel() : support.closePanel())}>
      <FloatingPanelContent
        returnFocusRef={support.returnFocusRef}
        aria-describedby="support-panel-description"
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <FloatingPanelDescription id="support-panel-description">Contact {BRAND_NAME} support</FloatingPanelDescription>
        {view.name === "home" ? (
          <PanelHome />
        ) : view.name === "topics" ? (
          <TopicsView followUpOf={view.followUpOf} message={view.message} linked={view.linked} />
        ) : view.name === "compose" ? (
          <ComposeView key={view.intake ?? "compose"} draft={view.draft} error={view.error} intake={view.intake} />
        ) : view.name === "creating" ? (
          <PanelChat
            ticketId={null}
            onBack={() => {}}
            composerRef={composerRef}
            creating={{ title: findCategory(view.draft.category)?.label ?? "New ticket", message: view.optimistic }}
          />
        ) : (
          <PanelChat key={view.ticketId} ticketId={view.ticketId} onBack={goHome} composerRef={composerRef} />
        )}
      </FloatingPanelContent>
    </FloatingPanel>
  );
}
