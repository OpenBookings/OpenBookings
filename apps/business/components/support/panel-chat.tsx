"use client";

import { ArrowLeft, ArrowUp, Ellipsis, X } from "lucide-react";
import * as React from "react";
import { ConsoleLink } from "@/components/dashboard/console-link";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FloatingPanelClose, FloatingPanelTitle } from "@/components/ui/floating-panel";
import { Textarea } from "@/components/ui/textarea";
import { presence } from "@/lib/support/activity";
import { categoryLabel, SUPPORT_MESSAGE_MAX } from "@/lib/support/categories";
import { ASSISTANT_CARD_COPY, type AssistantCard } from "@openbookings/support/assistant-card";
import { lastAssistantMessage, timeline, type ChatMessage } from "@/lib/support/chat";
import { AI_COPY } from "@/lib/support/copy";
import { ticketRef } from "@/lib/support/references";
import type { TicketDetail } from "@/lib/support/types";
import { waitEstimate } from "@/lib/support/working-hours";
import { cn } from "@/lib/utils";
import { AttachButton, AttachmentChips, sendableFiles, type PickedFile } from "./attach-files";
import { ChatMessages } from "./chat-messages";
import { RoyStage } from "./roy-stage";
import { useSupport, type ChatState } from "./support-provider";
import { BookingRef } from "./ticket-bits";

/** How far Roy's stage reaches down over the conversation, in pixels. */
const STAGE_HEIGHT = 152;

/** The floating buttons in the panel's top corners. */
const FLOATING = "size-10 rounded-xl border bg-popover shadow-md hover:bg-accent";

/**
 * What the ticket is about, as the first line of the conversation: it scrolls
 * away under Roy like the messages do.
 */
function TicketChip({ ticket }: { ticket: TicketDetail }) {
  const linked = ticket.linked;
  return (
    <div className="flex max-w-full items-center gap-1.5 self-center rounded-md border px-2.5 py-1 text-[11px] text-muted-foreground">
      <span className="font-medium text-foreground">{categoryLabel(ticket.category)}</span>
      <span className="tabular-nums">{ticketRef(ticket.reference)}</span>
      {linked ? (
        <>
          <span aria-hidden>·</span>
          {/* A listing link switches to that hotel: ConsoleLink makes it a full page load. */}
          <ConsoleLink
            href={
              linked.type === "booking"
                ? `/dashboard/bookings/reservations?id=${encodeURIComponent(linked.id)}`
                : `/dashboard/listings/property?property=${encodeURIComponent(linked.id)}`
            }
            className="min-w-0 truncate text-foreground hover:underline"
          >
            {linked.type === "booking" ? <BookingRef bookingId={linked.id} /> : <span className="font-medium">{linked.label}</span>}
          </ConsoleLink>
        </>
      ) : null}
    </div>
  );
}

/** "Did this answer your question?" — under the latest assistant reply, while it's with the assistant. */
function AnswerCheck({ onNo, onResolve }: { onNo: () => void; onResolve: () => void }) {
  const [answer, setAnswer] = React.useState<"yes" | null>(null);
  if (answer === "yes") {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span>Glad it helped.</span>
        <Button variant="outline" size="xs" onClick={onResolve}>
          Mark as resolved
        </Button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground" role="group" aria-label="Did this answer your question?">
      <span>Did this answer your question?</span>
      <Button variant="outline" size="xs" onClick={() => setAnswer("yes")}>
        Yes
      </Button>
      <Button variant="outline" size="xs" onClick={onNo}>
        No
      </Button>
    </div>
  );
}

/**
 * Under an assistant card (e.g. payouts are in Stripe), in place of
 * "Did this answer your question?": the card's question, a person, or close.
 */
function CardActions({ card, onPerson, onClose }: { card: AssistantCard; onPerson: () => void; onClose: () => void }) {
  const copy = ASSISTANT_CARD_COPY[card];
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" role="group" aria-label={copy.question}>
      <span>{copy.question}</span>
      <Button variant="outline" size="xs" onClick={onPerson}>
        {copy.personButton}
      </Button>
      <Button variant="outline" size="xs" onClick={onClose}>
        {copy.closeButton}
      </Button>
    </div>
  );
}

/** The floating pill at the bottom; the conversation fades out above it. */
function ComposerShell({ children, below }: { children: React.ReactNode; below?: React.ReactNode }) {
  return (
    <div className="relative shrink-0 px-3 pt-1 pb-2">
      <div aria-hidden className="support-composer-fade pointer-events-none absolute inset-x-0 -top-6 h-6" />
      {children}
      {below}
    </div>
  );
}

function Composer({
  ticketId,
  assistantActive,
  autoFocusRef,
}: {
  ticketId: string;
  assistantActive: boolean;
  autoFocusRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const support = useSupport();
  const [text, setText] = React.useState("");
  const [files, setFiles] = React.useState<PickedFile[]>([]);
  const ready = text.trim().length > 0 || sendableFiles(files).length > 0;
  const nearLimit = text.length > SUPPORT_MESSAGE_MAX * 0.9;

  // The composer mounts once the ticket has loaded: take focus then.
  React.useEffect(() => {
    autoFocusRef.current?.focus();
  }, [autoFocusRef]);

  const send = () => {
    if (!ready || text.length > SUPPORT_MESSAGE_MAX) return;
    void support.sendMessage(ticketId, text.trim(), sendableFiles(files));
    setText("");
    setFiles([]);
  };

  // Roy's disclosure must stay; with people there is nothing to add under the composer.
  const below =
    assistantActive || nearLimit ? (
      <div className="flex flex-wrap items-center justify-center gap-x-1 px-1 pt-1.5 text-center text-[11px] text-muted-foreground">
        {assistantActive ? (
          <>
            <span>{AI_COPY.composerAssistant}</span>
            <span aria-hidden>·</span>
            <Button
              variant="link"
              size="xs"
              className="h-auto px-0 text-[11px]"
              onClick={() => void support.requestPerson(ticketId, "asked")}
            >
              {AI_COPY.talkToPerson}
            </Button>
          </>
        ) : null}
        {nearLimit ? (
          <span className="ml-1 tabular-nums" aria-live="polite">
            {text.length}/{SUPPORT_MESSAGE_MAX}
          </span>
        ) : null}
      </div>
    ) : null;

  return (
    <ComposerShell below={below}>
      <AttachmentChips files={files} onRemove={(id) => setFiles((prev) => prev.filter((f) => f.id !== id))} />
      <div className="flex items-end gap-1 rounded-xl border bg-popover p-1.5 shadow-lg transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50">
        <AttachButton files={files} onChange={setFiles} className="size-9 rounded-lg" />
        <Textarea
          ref={autoFocusRef}
          value={text}
          rows={1}
          maxLength={SUPPORT_MESSAGE_MAX}
          aria-label="Message"
          placeholder="Write a message…"
          className="max-h-32 min-h-9 resize-none border-0 bg-transparent px-1.5 py-2 shadow-none focus-visible:ring-0 dark:bg-transparent"
          onChange={(event) => {
            setText(event.target.value);
            if (event.target.value.trim()) support.notifyTyping(ticketId);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
        />
        <Button size="icon" className="size-9 rounded-lg" aria-label="Send message" disabled={!ready} onClick={send}>
          <ArrowUp />
        </Button>
      </div>
    </ComposerShell>
  );
}

function useNow(intervalMs: number, active: boolean) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, active]);
  return now;
}

export function PanelChat({
  ticketId,
  onBack,
  composerRef,
  creating,
}: {
  ticketId: string | null;
  onBack: () => void;
  composerRef: React.RefObject<HTMLTextAreaElement | null>;
  /** The optimistic first message while the ticket is being created. */
  creating?: { title: string; message: ChatMessage };
}) {
  const support = useSupport();
  const chat: ChatState | undefined = ticketId ? support.chats[ticketId] : undefined;
  const ticket = chat?.ticket ?? null;

  // Load on open; owners/admins viewing someone else's ticket have no
  // realtime, so refresh those on focus instead.
  const { loadChat, markSeen } = support;
  React.useEffect(() => {
    if (ticketId) void loadChat(ticketId);
  }, [ticketId, loadChat]);
  React.useEffect(() => {
    if (!ticketId || !ticket?.readOnly) return;
    const onFocus = () => void loadChat(ticketId);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [ticketId, ticket?.readOnly, loadChat]);

  // Seen while visible: on open and whenever a message arrives.
  const messageCount = chat?.messages.length ?? 0;
  const loaded = ticket !== null;
  React.useEffect(() => {
    if (!ticketId || !loaded || document.visibilityState !== "visible") return;
    markSeen(ticketId);
  }, [ticketId, loaded, messageCount, markSeen]);

  const messages = creating ? [creating.message] : (chat?.messages ?? []);
  const status = ticket?.status ?? "pending";
  const assistantActive = support.assistantEnabled && status === "pending";
  const now = useNow(5000, assistantActive && messages.at(-1)?.kind === "host");
  const who = presence({
    assistantEnabled: support.assistantEnabled,
    status,
    messages,
    botTyping: chat?.botTyping ?? false,
    personTyping: chat?.personTyping ?? null,
    assignee: ticket?.assignee ?? null,
    handedOff: Boolean(ticket?.handedOffAt),
    lastHostAt: creating ? creating.message.createdAt : (chat?.lastHostAt ?? null),
    waitEstimate: waitEstimate(support.hours),
    now,
  });

  const items = timeline(messages, {
    handedOffAt: ticket?.handedOffAt ? Date.parse(ticket.handedOffAt) : null,
    resolvedAt: ticket?.resolvedAt ? Date.parse(ticket.resolvedAt) : null,
    status,
  });
  const latestAssistant = assistantActive && !ticket?.readOnly ? lastAssistantMessage(messages) : null;
  const canResolve = Boolean(ticket && !ticket.readOnly && status !== "resolved");
  const title = ticket?.title ?? creating?.title ?? "Ticket";

  const followUp = () => {
    if (!ticket) return;
    support.openIntake({
      category: ticket.category,
      linked: ticket.linked ? { ...ticket.linked, detail: "" } : null,
      followUpOf: ticket.id,
    });
  };

  const lead = (
    <div className="flex flex-col items-center gap-1.5">
      {ticket ? <TicketChip ticket={ticket} /> : null}
      {ticket?.readOnly ? (
        <p className="text-[11px] text-muted-foreground">Opened by {ticket.openedBy?.name ?? "a former member"} · view only</p>
      ) : null}
      {support.connection === "reconnecting" && !ticket?.readOnly ? (
        <p className="text-[11px] text-muted-foreground" role="status">
          Reconnecting…
        </p>
      ) : null}
    </div>
  );

  return (
    <>
      <FloatingPanelTitle className="sr-only">
        {title}
        {ticket ? ` ${ticketRef(ticket.reference)}` : ""}
      </FloatingPanelTitle>

      <div className="relative flex min-h-0 flex-1 flex-col">
        {chat?.error && !ticket ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 pt-40 text-center text-sm text-muted-foreground">
            <p role="alert">{chat.error}</p>
            <Button variant="outline" size="sm" onClick={() => ticketId && void loadChat(ticketId)}>
              Try again
            </Button>
          </div>
        ) : (
          <ChatMessages
            items={items}
            loading={!creating && (!chat || (chat.loading && chat.messages.length === 0))}
            appOrigin={support.appOrigin}
            assistantLinkOrigins={support.assistantLinkOrigins}
            onRetry={(key) => ticketId && support.retryMessage(ticketId, key)}
            contentClassName="pt-40"
            scrollMargin={STAGE_HEIGHT}
            lead={lead}
            answerCheck={
              latestAssistant && ticketId
                ? {
                    messageKey: latestAssistant.key,
                    node: latestAssistant.card ? (
                      <CardActions
                        key={latestAssistant.key}
                        card={latestAssistant.card}
                        onPerson={() => void support.requestPerson(ticketId, "asked")}
                        onClose={() => void support.resolveTicket(ticketId)}
                      />
                    ) : (
                      <AnswerCheck
                        key={latestAssistant.key}
                        onNo={() => void support.requestPerson(ticketId, "not_answered")}
                        onResolve={() => void support.resolveTicket(ticketId)}
                      />
                    ),
                  }
                : undefined
            }
          />
        )}

        <RoyStage
          presence={who}
          onTalkToPerson={ticketId && !ticket?.readOnly ? () => void support.requestPerson(ticketId, "asked") : undefined}
          leading={
            <Button variant="ghost" size="icon" className={FLOATING} aria-label="Back" disabled={Boolean(creating)} onClick={onBack}>
              <ArrowLeft />
            </Button>
          }
          trailing={
            <div className="flex h-10 items-center rounded-xl border bg-popover shadow-md">
              {canResolve ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" className="size-9.5 rounded-lg" aria-label="Ticket actions">
                      <Ellipsis />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => ticketId && void support.resolveTicket(ticketId)}>
                      Mark as resolved
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
              <FloatingPanelClose asChild>
                <Button variant="ghost" size="icon" className="size-9.5 rounded-lg" aria-label="Close support">
                  <X />
                </Button>
              </FloatingPanelClose>
            </div>
          }
        />
      </div>

      {chat?.error && ticket ? (
        <p className="shrink-0 px-4 pb-1 text-center text-xs text-destructive" role="alert">
          {chat.error}
        </p>
      ) : null}

      {creating ? (
        <ComposerShell>
          <p className="rounded-xl border bg-popover px-4 py-3 text-center text-xs text-muted-foreground shadow-lg">Starting your chat…</p>
        </ComposerShell>
      ) : ticket && status === "resolved" ? (
        <ComposerShell>
          <div
            className={cn(
              "flex items-center gap-2 rounded-xl border bg-popover py-2 pr-2 pl-4 text-sm shadow-lg",
              ticket.readOnly && "justify-center pr-4",
            )}
          >
            <span className="flex-1 text-muted-foreground">This ticket is resolved. Still need help?</span>
            {!ticket.readOnly ? (
              <Button size="sm" onClick={followUp}>
                Open a new ticket
              </Button>
            ) : null}
          </div>
        </ComposerShell>
      ) : ticket && !ticket.readOnly && ticketId ? (
        <Composer ticketId={ticketId} assistantActive={assistantActive} autoFocusRef={composerRef} />
      ) : null}
    </>
  );
}
