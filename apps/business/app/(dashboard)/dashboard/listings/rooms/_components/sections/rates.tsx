"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import posthog from "posthog-js";
import {
  ArchiveIcon,
  ArrowRightIcon,
  CircleAlertIcon,
  CopyIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  StarIcon,
} from "lucide-react";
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
import { PageHeader } from "@/components/dashboard/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { useEditAccess, ViewOnlyHint } from "@/components/dashboard/edit-access";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { archiveRate, duplicateRate, setFeaturedRate, setRateActive } from "../../_lib/actions";
import { TIER_LABELS } from "@openbookings/pricing";
import { conditionsSummary, includesSummary } from "../../_lib/derive";
import { featuredToastText, featuredTwinIds } from "../../_lib/featured";
import { cn } from "@/lib/utils";
import type { RatePlanRecord } from "../../_lib/types";
import { RateSheet } from "../rate-sheet";
import { NonRefundableConfirmDialog } from "../../../_components/non-refundable-check";
import { PriceHistorySheet } from "../../../_components/price-history-sheet";
import { saveRecommendedPrice } from "../../../_components/recommended-price";
import { LowestPrice } from "../lowest-price";
import type { NonRefundableWarning } from "../../_lib/refundable-guard";
import type { RoomSectionProps } from "./props";
import { runAction } from "@/lib/run-action";

/**
 * The rates sold on this room. Each rate saves from its own Sheet, so this
 * section has no footer. The Sheet is addressed by `?rate=<id>` or
 * `?rate=new`, which makes it linkable and lets it survive a refresh.
 */
export function RatesSection({ data, managed = false }: RoomSectionProps) {
  const { room, rates } = data;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [notice, setNotice] = React.useState<string | null>(null);
  const [togglingId, setTogglingId] = React.useState<string | null>(null);
  const { canEdit } = useEditAccess();
  const [archiving, setArchiving] = React.useState<RatePlanRecord | null>(null);
  // A switch-on that leaves a Non-refundable rate at or above its comparable
  // rate: asked about, then sent again confirmed (Annex B B.4).
  const [asking, setAsking] = React.useState<{
    rate: RatePlanRecord;
    active: boolean;
    warnings: NonRefundableWarning[];
  } | null>(null);
  const [answering, setAnswering] = React.useState(false);
  const [starringId, setStarringId] = React.useState<string | null>(null);

  const rateParam = searchParams.get("rate");
  const sheetRate = rateParam && rateParam !== "new" ? rates.find((r) => r.id === rateParam) ?? null : null;
  // An id that is not one of this room's live rates (archived, another
  // room's, made up) opens nothing rather than an empty form.
  const sheetOpen = rateParam === "new" || sheetRate !== null;

  const pricingHref = `/dashboard/listings/rates-availability`;

  function setRateParam(value: string | null) {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set("rate", value);
    else params.delete("rate");
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  async function toggle(rate: RatePlanRecord, active: boolean, confirmed = false) {
    setTogglingId(rate.id);
    setNotice(null);
    const outcome = await runAction(() => setRateActive(room.id, rate.id, active, confirmed), {
      onSettled: () => setTogglingId(null),
    });
    const result = outcome.ok
      ? outcome.value
      : ({ ok: false, code: undefined, warnings: undefined, error: outcome.message } as const);
    if (!result.ok && result.code === "non_refundable" && result.warnings) {
      setAsking({ rate, active, warnings: result.warnings });
      return;
    }
    if (!result.ok) {
      // Explained inline, not just toasted: it is a rule, not a glitch.
      setNotice(result.error);
      return;
    }
    posthog.capture(active ? "rate_activated" : "rate_deactivated");
    router.refresh();
  }

  async function duplicate(rate: RatePlanRecord) {
    const outcome = await runAction(() => duplicateRate(room.id, rate.id));
    const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
    if (!result.ok) {
      toast.error("Not duplicated", { description: result.error });
      return;
    }
    posthog.capture("rate_duplicated");
    toast.success("Rate duplicated", { description: "The copy is switched off until you review it." });
    router.refresh();
  }

  /**
   * The star: feature `rate` on the hotel page (or, with null, none). One per
   * room, so starring another moves it; the toast says from where, and Undo
   * puts the star back on the rate that had it.
   */
  async function feature(rate: RatePlanRecord | null, undo = false) {
    const previous = rates.find((r) => r.id === room.featuredRateId) ?? null;
    const twins = featuredTwinIds(rates, room.featuredRateId);
    setStarringId(rate?.id ?? previous?.id ?? null);
    setNotice(null);
    const outcome = await runAction(() => setFeaturedRate(room.id, rate?.id ?? null), {
      onSettled: () => setStarringId(null),
    });
    const result = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
    if (!result.ok) {
      setNotice(result.error);
      return;
    }
    router.refresh();
    if (undo) return;
    posthog.capture(rate ? "rate_featured" : "rate_unfeatured");
    const message = rate ? featuredToastText(rate, previous, twins) : `${previous?.name ?? "The rate"} is no longer featured.`;
    toast.success(message, { action: { label: "Undo", onClick: () => void feature(previous, true) } });
  }

  const activeCount = rates.filter((r) => r.active).length;
  const twinIds = featuredTwinIds(rates, room.featuredRateId);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Rates"
        description="What guests can book on this room, and on what terms. Each rate saves on its own."
        className="border-b px-6 py-5"
      />

      <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-6 py-6">
        {activeCount === 0 && (
          <Alert role="alert">
            <CircleAlertIcon />
            <AlertTitle>This section is not finished</AlertTitle>
            <AlertDescription>
              A room needs at least one active rate before it can be published. A rate can be
              switched on once it has a price in Rates &amp; Availability.
            </AlertDescription>
          </Alert>
        )}

        {notice && (
          <Alert variant="destructive" role="alert">
            <CircleAlertIcon />
            <AlertTitle>That change was not made</AlertTitle>
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        )}

        <LowestPrice key={room.minPriceCents} roomId={room.id} cents={room.minPriceCents} managed={managed} />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href={pricingHref}
            className="inline-flex items-center gap-1 text-muted-foreground text-sm hover:text-foreground"
          >
            Pricing is set in R&amp;A
            <ArrowRightIcon className="size-3.5" aria-hidden />
          </Link>
          <div className="flex items-center gap-2">
            <PriceHistorySheet roomId={room.id} roomName={room.name} managed={managed} />
            <ViewOnlyHint>
              <Button size="sm" disabled={!canEdit} onClick={() => setRateParam("new")}>
                <PlusIcon />
                Add rate
              </Button>
            </ViewOnlyHint>
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border">
          <Table>
            <TableHeader className="bg-muted">
              <TableRow>
                <TableHead className="w-10">
                  <StarIcon className="size-3.5" aria-hidden />
                  <span className="sr-only">Featured</span>
                </TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Includes</TableHead>
                <TableHead>Conditions</TableHead>
                <TableHead>Cancellation</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rates.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-24 text-center text-muted-foreground">
                    No rates yet. Add one to start selling this room.
                  </TableCell>
                </TableRow>
              ) : (
                rates.map((rate) => {
                  const policy = rate.refundable
                    ? TIER_LABELS[data.property.cancellationTier]
                    : TIER_LABELS.non_refundable;
                  // Switching on needs a price; switching off is always offered
                  // and the server explains if it is refused.
                  const lockedOff = !rate.active && !rate.priced;
                  const statusSwitch = (
                    <Switch
                      checked={rate.active}
                      disabled={!canEdit || togglingId === rate.id || lockedOff}
                      onCheckedChange={(c) => toggle(rate, c)}
                      aria-label={`${rate.name} active`}
                    />
                  );
                  const isFeatured = rate.id === room.featuredRateId;
                  const isTwin = twinIds.has(rate.id);
                  const star = (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-pressed={isFeatured}
                      aria-label={isFeatured ? `Stop featuring ${rate.name}` : `Feature ${rate.name} on the hotel page`}
                      disabled={!canEdit || starringId !== null}
                      onClick={() => void feature(isFeatured ? null : rate)}
                      className={cn(
                        isFeatured && "bg-state-attention/15 text-state-attention hover:bg-state-attention/20",
                        isTwin && "text-state-attention/60",
                        !isFeatured && !isTwin && "text-muted-foreground",
                      )}
                    >
                      <StarIcon className={cn(isFeatured && "fill-current", isTwin && "fill-current opacity-50")} />
                    </Button>
                  );
                  return (
                    <TableRow key={rate.id}>
                      <TableCell>
                        {!canEdit ? (
                          <ViewOnlyHint>{star}</ViewOnlyHint>
                        ) : (
                          <Tooltip>
                            <TooltipTrigger asChild>{star}</TooltipTrigger>
                            <TooltipContent>
                              {isFeatured
                                ? "Shown first on the hotel page. Click to stop featuring it."
                                : isTwin
                                  ? "Shares the featured card. Click to feature this version instead."
                                  : "Show it first on the hotel page"}
                            </TooltipContent>
                          </Tooltip>
                        )}
                      </TableCell>
                      <TableCell className="max-w-48">
                        <button
                          type="button"
                          onClick={() => setRateParam(rate.id)}
                          className="block max-w-full truncate rounded-sm text-left font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {rate.name}
                        </button>
                        {isFeatured && (
                          <Badge variant="outline" className="mt-1 border-state-attention/30 bg-state-attention/15">
                            Featured
                          </Badge>
                        )}
                        {isTwin && <p className="mt-1 text-muted-foreground text-xs">Shares the featured card</p>}
                        {!rate.priced && (
                          <Badge variant="outline" className="mt-1">
                            No price yet
                          </Badge>
                        )}

                      </TableCell>
                      <TableCell className="max-w-48 truncate text-sm">{includesSummary(rate)}</TableCell>
                      <TableCell className="text-sm">
                        {conditionsSummary(rate.minAdvanceDays, rate.maxAdvanceDays)}
                      </TableCell>
                      <TableCell className="max-w-56 truncate text-sm">
                        {policy}
                      </TableCell>
                      <TableCell>
                        {!canEdit ? (
                          <ViewOnlyHint>{statusSwitch}</ViewOnlyHint>
                        ) : lockedOff ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="inline-flex">{statusSwitch}</span>
                            </TooltipTrigger>
                            <TooltipContent>Set a price in R&amp;A first</TooltipContent>
                          </Tooltip>
                        ) : (
                          statusSwitch
                        )}
                      </TableCell>
                      <TableCell>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon-xs" aria-label={`Actions for ${rate.name}`}>
                              <MoreHorizontalIcon />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => setRateParam(rate.id)}>
                              <PencilIcon />
                              {canEdit ? "Edit" : "View"}
                            </DropdownMenuItem>
                            <DropdownMenuItem disabled={!canEdit} onSelect={() => void duplicate(rate)}>
                              <CopyIcon />
                              Duplicate
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" disabled={!canEdit} onSelect={() => setArchiving(rate)}>
                              <ArchiveIcon />
                              Archive
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      <RateSheet
        open={sheetOpen}
        rate={sheetRate}
        roomId={room.id}
        roomName={room.name}
        pricingHref={pricingHref}
        propertyTier={data.property.cancellationTier}
        policyVersion={data.property.policyVersion}
        roomRates={rates}
        featuredRateId={room.featuredRateId}
        today={data.property.today}
        onClose={() => setRateParam(null)}
      />

      <NonRefundableConfirmDialog
        warnings={asking?.warnings ?? null}
        ownRateId={asking?.rate.id ?? null}
        pending={answering}
        onCancel={() => setAsking(null)}
        // Closed before the switch is tried again, so a fresh question can open.
        onSaveAnyway={() => {
          if (!asking) return;
          setAsking(null);
          void toggle(asking.rate, asking.active, true);
        }}
        onUsePrice={async (cents) => {
          if (!asking) return;
          setAnswering(true);
          const outcome = await runAction(() => saveRecommendedPrice(asking.rate.id, cents, asking.rate.barCents), {
            onSettled: () => setAnswering(false),
          });
          const priced = outcome.ok ? outcome.value : ({ ok: false, error: outcome.message } as const);
          setAsking(null);
          if (priced.ok) await toggle(asking.rate, asking.active);
          else setNotice(priced.error);
        }}
      />

      <ArchiveRateDialog
        roomId={room.id}
        rate={archiving}
        onClose={() => setArchiving(null)}
        onDeactivate={(rate) => toggle(rate, false)}
      />
    </div>
  );
}

/**
 * Archive is a soft delete, refused while bookings still hold the rate. The
 * refusal offers the alternative that is always safe: switch it off, which
 * stops new bookings and leaves existing ones alone.
 */
function ArchiveRateDialog({
  roomId,
  rate,
  onClose,
  onDeactivate,
}: {
  roomId: string;
  rate: RatePlanRecord | null;
  onClose: () => void;
  onDeactivate: (rate: RatePlanRecord) => Promise<void>;
}) {
  const router = useRouter();
  const [pending, setPending] = React.useState(false);
  const [blocked, setBlocked] = React.useState<{ message: string; offerOff: boolean } | null>(null);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (rate) setBlocked(null);
  }, [rate]);

  async function archive() {
    if (!rate) return;
    setPending(true);
    const outcome = await runAction(() => archiveRate(roomId, rate.id), { onSettled: () => setPending(false) });
    const result = outcome.ok ? outcome.value : ({ ok: false, code: undefined, error: outcome.message } as const);
    if (!result.ok) {
      setBlocked({
        message: result.error,
        offerOff: result.code === "future_bookings" && rate.active,
      });
      return;
    }
    posthog.capture("rate_archived");
    toast.success("Rate archived", { description: `${rate.name} is no longer offered.` });
    onClose();
    router.refresh();
  }

  return (
    <AlertDialog open={rate !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {blocked ? "This rate cannot be archived yet" : `Archive ${rate?.name ?? "this rate"}?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {blocked?.message ??
              "Guests will no longer be offered it, and it leaves Rates & Availability. Past bookings keep it on record."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{blocked ? "Close" : "Cancel"}</AlertDialogCancel>
          {!blocked && (
            <AlertDialogAction
              variant="destructive"
              disabled={pending}
              onClick={(e) => {
                e.preventDefault();
                void archive();
              }}
            >
              {pending && <Spinner />}
              Archive
            </AlertDialogAction>
          )}
          {blocked?.offerOff && rate && (
            <AlertDialogAction
              disabled={pending}
              onClick={async (e) => {
                e.preventDefault();
                setPending(true);
                try {
                  await onDeactivate(rate);
                } finally {
                  setPending(false);
                }
                onClose();
              }}
            >
              {pending && <Spinner />}
              Switch off instead
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
