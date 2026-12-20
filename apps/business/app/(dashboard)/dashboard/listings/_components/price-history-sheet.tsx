"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { HistoryIcon, Undo2Icon } from "lucide-react";
import { toast } from "sonner";
import { formatCents } from "@openbookings/pricing/money";
import { useEditAccess, ViewOnlyHint } from "@/components/dashboard/edit-access";
import { InlineLoader } from "@/components/dashboard/inline-loader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { runAction } from "@/lib/run-action";
import { formatDateRange, formatTimestamp } from "../rates-availability/_lib/format";
import { priceHistory, undoPrices } from "../rates-availability/_lib/price-history-actions";
import type { PriceHistoryChange, PriceHistoryEntry } from "../rates-availability/_lib/price-changes";

/** How many lines of one save show before "Show all". */
const LINES = 4;

/**
 * Who changed which price, newest first, with Undo per save. For one room, or
 * without `roomId` the whole hotel. Read when it opens, so it is never older
 * than that.
 */
export function PriceHistorySheet({ roomId, roomName, managed = false }: { roomId?: string; roomName?: string; managed?: boolean }) {
  const router = useRouter();
  const { canEdit } = useEditAccess();
  const [open, setOpen] = React.useState(false);
  const [entries, setEntries] = React.useState<PriceHistoryEntry[] | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [undoing, setUndoing] = React.useState<string | null>(null);
  const [refused, setRefused] = React.useState<{ id: string; error: string } | null>(null);

  async function load() {
    const outcome = await runAction(() => priceHistory(roomId));
    if (outcome.ok) setEntries(outcome.value);
    setFailed(outcome.ok ? null : outcome.message);
  }

  async function undo(entry: PriceHistoryEntry) {
    setUndoing(entry.id);
    setRefused(null);
    const outcome = await runAction(() => undoPrices(entry.id), { onSettled: () => setUndoing(null) });
    const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
    if (!result.ok) {
      setRefused({ id: entry.id, error: result.error });
      return;
    }
    toast.success("Undone. The old prices are back.");
    router.refresh();
    await load();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) return;
        setEntries(null);
        setRefused(null);
        void load();
      }}
    >
      <SheetTrigger asChild>
        <Button variant="outline" size={roomId ? "sm" : "default"}>
          <HistoryIcon />
          Price history
        </Button>
      </SheetTrigger>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-md">
        <SheetHeader className="border-b">
          <SheetTitle>Price history{roomName ? ` · ${roomName}` : ""}</SheetTitle>
          <SheetDescription>
            {managed
              ? "Prices your team set here. SiteMinder sets this hotel's prices now, so they can't be undone."
              : "Prices your team set here. Undo puts back what was there before; bookings already made keep their price."}
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {failed ? (
            <Alert variant="destructive" className="m-4 w-auto">
              <AlertDescription>{failed}</AlertDescription>
            </Alert>
          ) : entries === null ? (
            <InlineLoader label="Loading price history" />
          ) : entries.length === 0 ? (
            <p className="px-4 py-10 text-center text-muted-foreground text-sm">No price changes yet.</p>
          ) : (
            <ol className="divide-y">
              {entries.map((entry) => (
                <li key={entry.id} className="space-y-2 px-4 py-3 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{entry.by ?? "Someone who left the team"}</p>
                      <p className="text-muted-foreground text-xs">
                        {formatTimestamp(entry.at)}
                        {entry.undoes && " · undid an earlier change"}
                      </p>
                    </div>
                    {entry.undone ? (
                      <Badge variant="outline">Undone</Badge>
                    ) : managed ? null : (
                      <ViewOnlyHint>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={!canEdit || undoing !== null}
                          onClick={() => void undo(entry)}
                        >
                          {undoing === entry.id ? <Spinner /> : <Undo2Icon />}
                          Undo
                        </Button>
                      </ViewOnlyHint>
                    )}
                  </div>
                  <Changes changes={entry.changes} showRoom={!roomId} />
                  {refused?.id === entry.id && (
                    <p role="alert" className="text-destructive text-sm">
                      {refused.error}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Changes({ changes, showRoom }: { changes: PriceHistoryChange[]; showRoom: boolean }) {
  const [all, setAll] = React.useState(false);
  const shown = all ? changes : changes.slice(0, LINES);
  return (
    <>
      <ul className="space-y-1.5">
        {shown.map((c, i) => (
          <li key={i} className="flex items-start justify-between gap-4">
            <span className="min-w-0">
              <span className="block truncate">{c.rateName ?? "Lowest price"}</span>
              <span className="block text-muted-foreground text-xs">
                {[
                  showRoom && c.roomName,
                  c.kind === "dates" && c.start && c.end ? formatDateRange(c.start, c.end) : c.kind === "base" && "Base rate",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            <span className="shrink-0 whitespace-nowrap tabular-nums">
              <span className="text-muted-foreground">{priceText(c, c.beforeCents)}</span>
              <span aria-hidden> → </span>
              <span className="sr-only"> became </span>
              {priceText(c, c.afterCents)}
            </span>
          </li>
        ))}
      </ul>
      {!all && changes.length > LINES && (
        <Button variant="link" className="h-auto p-0 text-xs" onClick={() => setAll(true)}>
          Show all {changes.length}
        </Button>
      )}
    </>
  );
}

/** A date without its own price follows the base rate; a room or rate without one has none. */
function priceText(change: PriceHistoryChange, cents: number | null): string {
  if (cents !== null) return formatCents(cents);
  return change.kind === "dates" ? "base rate" : "none";
}
