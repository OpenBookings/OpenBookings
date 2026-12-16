"use client";

import {
  ArrowLeft,
  ArrowUp,
  Bug,
  Building2,
  CalendarCheck,
  CalendarRange,
  CreditCard,
  Ellipsis,
  KeyRound,
  Plus,
  X,
  type LucideIcon,
} from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { FloatingPanelClose, FloatingPanelTitle } from "@/components/ui/floating-panel";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Textarea } from "@/components/ui/textarea";
import { runAction } from "@/lib/run-action";
import { searchLinkablesAction } from "@/lib/support/actions";
import { findCategory, SUPPORT_CATEGORIES, SUPPORT_MESSAGE_MAX, type LinkedKind } from "@/lib/support/categories";
import { AI_COPY, TEAM_ONLY_DISCLOSURE } from "@/lib/support/copy";
import type { LinkOption } from "@/lib/support/types";
import { responseLine } from "@/lib/support/working-hours";
import { cn } from "@/lib/utils";
import { RoyBell } from "./roy-bell";
import { useSupport, type IntakeDraft } from "./support-provider";

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  bookings: CalendarCheck,
  payments: CreditCard,
  availability: CalendarRange,
  listing: Building2,
  account: KeyRound,
  broken: Bug,
  other: Ellipsis,
};

export function CategoryIcon({ id, className }: { id: string; className?: string }) {
  const Icon = CATEGORY_ICONS[id] ?? Ellipsis;
  return <Icon className={className} aria-hidden />;
}

/** The floating buttons in the panel's top corners. */
const FLOATING = "size-10 rounded-xl border bg-popover shadow-md hover:bg-accent";

function TopBar({ onBack }: { onBack?: () => void }) {
  return (
    <div className="flex shrink-0 items-center justify-between p-3">
      {onBack ? (
        <Button variant="ghost" size="icon" className={FLOATING} aria-label="Back" onClick={onBack}>
          <ArrowLeft />
        </Button>
      ) : (
        <span />
      )}
      <FloatingPanelClose asChild>
        <Button variant="ghost" size="icon" className={FLOATING} aria-label="Close support">
          <X />
        </Button>
      </FloatingPanelClose>
    </div>
  );
}

/** Who answers, said before the first message (EU AI Act Art. 50). */
function Disclosure() {
  const support = useSupport();
  return (
    <p className="px-1 pt-1.5 text-center text-[11px] text-muted-foreground">
      {support.assistantEnabled ? AI_COPY.composerAssistant : TEAM_ONLY_DISCLOSURE}
      <span aria-hidden> · </span>
      {responseLine(support.hours)}
    </p>
  );
}

/** "What's it about?": seven tiles, an icon and one word each. */
export function TopicsView({
  followUpOf,
  message = "",
  linked = null,
}: {
  followUpOf: string | null;
  message?: string;
  linked?: LinkOption | null;
}) {
  const support = useSupport();
  const firstRef = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => {
    const frame = requestAnimationFrame(() => firstRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  const pick = (category: string) => {
    // A tagged booking or listing stays when the new topic takes that kind.
    const kind = findCategory(category)?.linked;
    const draft: IntakeDraft = { category, linked: kind && linked?.type === kind ? linked : null, message, followUpOf };
    support.setView({ name: "compose", draft });
    support.draftTicket(draft);
  };

  return (
    <>
      <TopBar onBack={() => support.setView({ name: "home" })} />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-4">
        <div className="pointer-events-none -mt-8 flex flex-col items-center gap-1">
          <RoyBell mood="rest" size={120} />
          <FloatingPanelTitle className="text-lg">What&apos;s it about?</FloatingPanelTitle>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-2" role="group" aria-label="Topic">
          {SUPPORT_CATEGORIES.map((c, i) => (
            <button
              key={c.id}
              ref={i === 0 ? firstRef : undefined}
              type="button"
              onClick={() => pick(c.id)}
              className={cn(
                "flex h-14 items-center gap-3 rounded-xl border bg-card px-3.5 text-left text-[15px] font-semibold transition-colors outline-none",
                "hover:border-muted-foreground/40 hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring",
                SUPPORT_CATEGORIES.length % 2 === 1 && i === SUPPORT_CATEGORIES.length - 1 && "col-span-2",
              )}
            >
              <CategoryIcon id={c.id} className="size-5 shrink-0" />
              {c.label}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <Disclosure />
      </div>
    </>
  );
}

/** A tag in the message box: icon or not, with × to take it off. */
function Tag({
  children,
  strong,
  onRemove,
  removeLabel,
}: {
  children: React.ReactNode;
  strong?: boolean;
  onRemove?: () => void;
  removeLabel: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-7 max-w-full items-center gap-1.5 rounded-lg pr-1 pl-2 text-[13px]",
        strong ? "bg-primary font-semibold text-primary-foreground" : "bg-muted text-foreground",
        !onRemove && "pr-2",
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5 truncate">{children}</span>
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={removeLabel}
          className="flex size-5 shrink-0 items-center justify-center rounded-md opacity-70 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" />
        </button>
      ) : null}
    </span>
  );
}

/** "+ Booking" / "+ Listing": search the org's own, on the server. */
function AddTag({ kind, onPick }: { kind: LinkedKind; onPick: (value: LinkOption) => void }) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<{ key: string; options: LinkOption[]; error?: string }>({
    key: "",
    options: [],
  });
  const searchKey = `${kind}:${query}`;
  const loading = open && results.key !== searchKey;

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const key = `${kind}:${query}`;
    const timer = setTimeout(async () => {
      const outcome = await runAction(() => searchLinkablesAction(kind, query));
      if (cancelled) return;
      if (!outcome.ok) {
        setResults({ key, options: [], error: outcome.message });
        return;
      }
      setResults({ key, options: outcome.value.ok ? outcome.value.data : [] });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, kind]);

  // Before typing, bookings are only the recent and upcoming ones (USEFUL_BOOKINGS).
  const browsing = kind === "booking" && results.key === `${kind}:`;
  const label = kind === "booking" ? "Tag a booking" : "Tag a listing";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-7 items-center gap-1 rounded-lg border border-dashed border-foreground/30 px-2 text-[13px] outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus className="size-3.5" aria-hidden />
          {label}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput
            value={query}
            onValueChange={setQuery}
            placeholder={kind === "booking" ? "Reference or guest name" : "Listing name"}
          />
          <CommandList>
            <CommandEmpty>
              {loading
                ? "Searching…"
                : results.error
                  ? results.error
                  : browsing
                  ? "No recent or upcoming bookings. Search by reference or guest name."
                  : "Nothing found."}
            </CommandEmpty>
            <CommandGroup heading={browsing ? "Recent and upcoming" : undefined}>
              {results.options.map((option) => (
                <CommandItem
                  key={option.id}
                  value={option.id}
                  onSelect={() => {
                    onPick(option);
                    setOpen(false);
                  }}
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate">{option.label}</span>
                    {option.detail ? <span className="truncate text-xs text-muted-foreground">{option.detail}</span> : null}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
            {browsing && results.options.length > 0 ? (
              <p className="border-t px-3 py-2 text-xs text-muted-foreground">Type a reference or guest name to find older bookings.</p>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/**
 * The message box of a new ticket: the topic as a tag, the booking or
 * listing as a second one, the topic's tip as the grey text. Send opens the
 * chat at once.
 */
export function ComposeView({ draft, error, intake }: { draft: IntakeDraft; error?: string; intake?: number }) {
  const support = useSupport();
  const definition = findCategory(draft.category);
  const [message, setMessage] = React.useState(draft.message);
  const textRef = React.useRef<HTMLTextAreaElement>(null);
  const tooLong = message.length > SUPPORT_MESSAGE_MAX;

  React.useEffect(() => {
    const frame = requestAnimationFrame(() => textRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);

  if (!definition) return null;
  const update = (next: Partial<IntakeDraft>) => {
    const changed: IntakeDraft = { ...draft, message, ...next };
    support.setView({ name: "compose", draft: changed, intake });
    support.draftTicket(changed);
  };
  // A linked item only travels with the topic that offers it.
  const linked = definition.linked && draft.linked?.type === definition.linked ? draft.linked : null;

  const changeTopic = () =>
    support.setView({ name: "topics", followUpOf: draft.followUpOf, message, linked: draft.linked });

  const send = () => {
    if (tooLong) return;
    void support.submitTicket({ ...draft, linked, message });
  };

  return (
    <>
      <TopBar onBack={changeTopic} />
      <FloatingPanelTitle className="sr-only">New ticket: {definition.label}</FloatingPanelTitle>
      <div className="pointer-events-none -mt-8 flex justify-center">
        <RoyBell mood="rest" size={120} />
      </div>
      <div className="flex-1" />
      <form
        className="shrink-0 px-3 pb-2"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        {draft.followUpOf ? <p className="pb-1.5 text-center text-[11px] text-muted-foreground">Follow-up to an earlier ticket</p> : null}
        <div className="flex flex-col gap-2 rounded-xl border bg-popover p-2.5 shadow-lg transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring">
          <div className="flex flex-wrap items-center gap-1.5">
            <Tag
              strong
              removeLabel={`Change topic (${definition.label})`}
              onRemove={changeTopic}
            >
              <CategoryIcon id={definition.id} className="size-3.5 shrink-0" />
              {definition.label}
            </Tag>
            {linked ? (
              <Tag removeLabel={`Remove ${linked.label}`} onRemove={() => update({ linked: null })}>
                <span className="truncate">{linked.label}</span>
              </Tag>
            ) : definition.linked ? (
              <AddTag kind={definition.linked} onPick={(value) => update({ linked: value })} />
            ) : null}
          </div>
          <Textarea
            ref={textRef}
            value={message}
            rows={2}
            aria-label="Message"
            placeholder={definition.hint}
            aria-invalid={tooLong || undefined}
            className="max-h-40 min-h-12 resize-none border-0 bg-transparent px-0.5 py-1 shadow-none focus-visible:ring-0 dark:bg-transparent"
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                send();
              }
            }}
          />
          <div className="flex items-center justify-end gap-2">
            {message.length > SUPPORT_MESSAGE_MAX * 0.9 ? (
              <span className={cn("text-xs tabular-nums", tooLong ? "text-destructive" : "text-muted-foreground")} aria-live="polite">
                {message.length}/{SUPPORT_MESSAGE_MAX}
              </span>
            ) : null}
            <Button type="submit" size="icon" className="size-8 rounded-lg" aria-label="Send" disabled={tooLong}>
              <ArrowUp />
            </Button>
          </div>
        </div>
        {error ? (
          <p className="pt-1.5 text-center text-xs text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        {definition.note ? <p className="pt-1.5 text-center text-[11px] text-muted-foreground">{definition.note}</p> : null}
        <Disclosure />
      </form>
    </>
  );
}
