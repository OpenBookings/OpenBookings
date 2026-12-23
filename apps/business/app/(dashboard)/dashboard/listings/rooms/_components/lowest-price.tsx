"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { centsToInput, formatCents, parseEuroInput } from "@openbookings/pricing/money";
import { useEditAccess, ViewOnlyHint } from "@/components/dashboard/edit-access";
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
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { runAction } from "@/lib/run-action";
import type { LowestPriceLift } from "../../rates-availability/_lib/price-change-rules";
import { setLowestPrice } from "../../rates-availability/_lib/price-history-actions";

/**
 * The least a night in this room may cost. Saves on its own, like each rate.
 * When prices already sit under the new one, the host first sees which.
 */
export function LowestPrice({ roomId, cents, managed }: { roomId: string; cents: number | null; managed: boolean }) {
  const router = useRouter();
  const { canEdit } = useEditAccess();
  const stored = cents === null ? "" : centsToInput(cents);
  const [value, setValue] = React.useState(stored);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [asking, setAsking] = React.useState<{ cents: number; lifts: LowestPriceLift[]; confirmKey: string } | null>(null);
  const text = value.trim();

  async function save(confirmKey?: string) {
    setPending(true);
    setError(null);
    const outcome = await runAction(() => setLowestPrice({ roomId, price: text === "" ? null : text, confirmKey }), {
      onSettled: () => setPending(false),
    });
    const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
    if (!result.ok && "lifts" in result && result.lifts && result.confirmKey) {
      const typed = parseEuroInput(text);
      setAsking({ cents: typed.ok ? typed.cents : 0, lifts: result.lifts, confirmKey: result.confirmKey });
      return;
    }
    setAsking(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    toast.success(text === "" ? "Lowest price removed." : "Lowest price saved.");
    router.refresh();
  }

  return (
    <form
      className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 rounded-xl border px-4 py-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="min-w-0 max-w-md space-y-1">
        <Label htmlFor="lowest-price">Lowest price a night</Label>
        <p id="lowest-price-help" className="text-muted-foreground text-sm">
          {managed
            ? "Not used while SiteMinder sets this hotel's prices."
            : "Guests never pay less for a night in this room, whatever your pricing rules and discounts add up to. Leave it empty for none."}
        </p>
        {error && (
          <p id="lowest-price-error" role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <InputGroup className="w-32">
          <InputGroupAddon>€</InputGroupAddon>
          <InputGroupInput
            id="lowest-price"
            inputMode="decimal"
            placeholder="None"
            value={value}
            disabled={managed || !canEdit}
            aria-invalid={error !== null}
            aria-describedby={error ? "lowest-price-help lowest-price-error" : "lowest-price-help"}
            onChange={(e) => setValue(e.target.value)}
          />
        </InputGroup>
        {!managed && (
          <ViewOnlyHint>
            <Button type="submit" variant="outline" disabled={!canEdit || pending || text === stored}>
              {pending && <Spinner />}
              Save
            </Button>
          </ViewOnlyHint>
        )}
      </div>

      <AlertDialog open={asking !== null} onOpenChange={(open) => !open && !pending && setAsking(null)}>
        <AlertDialogContent>
          {asking && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Raise these prices to {formatCents(asking.cents)}?</AlertDialogTitle>
                <AlertDialogDescription>
                  They are under your new lowest price. Guests will pay {formatCents(asking.cents)} for those nights.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border text-sm">
                {asking.lifts.map((lift) => (
                  <li key={lift.rateId} className="flex items-start justify-between gap-4 px-3 py-2">
                    <span className="min-w-0 truncate font-medium">{lift.rateName}</span>
                    <span className="shrink-0 text-right text-muted-foreground">{liftText(lift)}</span>
                  </li>
                ))}
              </ul>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={pending}>Keep editing</AlertDialogCancel>
                <AlertDialogAction
                  disabled={pending}
                  onClick={(e) => {
                    e.preventDefault();
                    void save(asking.confirmKey);
                  }}
                >
                  {pending && <Spinner />}
                  Save
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}

/** "Base rate €90 · 12 dates" */
function liftText({ baseCents, dates }: LowestPriceLift): string {
  return [
    baseCents !== null && `Base rate ${formatCents(baseCents)}`,
    dates > 0 && `${dates} ${dates === 1 ? "date" : "dates"}`,
  ]
    .filter(Boolean)
    .join(" · ");
}
