"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Lock, Monitor } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/dashboard/page-header";
import { useEditAccess } from "@/components/dashboard/edit-access";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import type { ManagedRooms } from "@/lib/apps/managed-view";
import { AriManagedProvider } from "./managed-context";
import { runAction } from "@/lib/run-action";
import { useUnsavedChangesGuard } from "@/lib/use-unsaved-changes";
import { AriToolbar } from "./ari-toolbar";
import { AriGrid } from "./ari-grid";
import { AriDetailPanel } from "./ari-detail-panel";
import { AriEditDialogs, type DialogState } from "./edit-dialogs";
import { RangeActionBar } from "./range-action-bar";
import { roomHasIssues } from "../_lib/runs";
import { useAriDraft } from "../_lib/use-ari-draft";
import { PriceHistorySheet } from "../../_components/price-history-sheet";
import { PriceChangeDialog, priceQuestion, type PriceQuestion } from "../../_components/price-change-dialog";
import { publishAriChanges } from "../_lib/actions";
import { changeDates, recordWindow, windowsForDates, type VersionedWindow } from "../_lib/publish-windows";
import { RATES_CONFIRMATION_REQUIRED } from "../_lib/rates-confirmation";
import { RatesConfirmationDialog } from "./rates-confirmation-dialog";
import type {
  AriGridData,
  AriSelection,
  EditPrefill,
  RangeSelection,
  RatePlanRow,
  RoomTypeRow,
} from "../_lib/types";

/**
 * Client shell for the ARI screen.
 *
 * The date range and stay length live in the URL, not in component state:
 * they change what has to be queried, so they belong to the server round
 * trip — and it makes a particular week shareable and back-button-navigable.
 * Everything that is purely a view concern (collapse, filters, which cell the
 * panel is showing) stays local.
 *
 * Because the page keys this component on the property only, that local state
 * survives every date and stay-length change: filters stay on until the host
 * clears them, which is what "hide the rooms I'm not working on" has to mean
 * for someone stepping week by week through a season.
 */

interface AriViewProps {
  /** `today` is the property's own date; the demo grid has none, so the browser's stands in. */
  data: AriGridData & { today?: string };
  startDate: string;
  windowDays: number;
  /**
   * Whether this property's organisation has confirmed its rates include tax,
   * and whether this user may confirm it. The server enforces the rule; this
   * only decides what the host is shown.
   */
  rates: { confirmed: boolean; canConfirm: boolean; hasOrganisation: boolean };
  /**
   * Set while SiteMinder runs this hotel's rates: the grid shows them
   * read-only (the page also locks edits through EditAccessProvider).
   */
  managed?: ManagedRooms | null;
  /**
   * Whether the role may add a rate plan. Defaults to edit access; on a
   * managed hotel it stays open while every other edit is locked (R19).
   */
  canAddRatePlan?: boolean;
}

export function AriView({ data, startDate, windowDays, rates, managed = null, canAddRatePlan }: AriViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pending, startTransition] = React.useTransition();

  const [expandedRooms, setExpandedRooms] = React.useState<Set<string>>(
    // Collapsed by default: six room types by four rate plans is 24+ rows, and
    // a wall of them is exactly what this screen exists to avoid. A link that
    // names a room (`?room=`, the Overview's "Review prices") opens that one.
    () => {
      const room = searchParams.get("room");
      return new Set(room && data.rooms.some((r) => r.id === room) ? [room] : []);
    },
  );
  const [hiddenRoomIds, setHiddenRoomIds] = React.useState<Set<string>>(
    () => new Set(),
  );
  const [issuesOnly, setIssuesOnly] = React.useState(false);
  const [selection, setSelection] = React.useState<AriSelection | null>(null);
  const [dialog, setDialog] = React.useState<DialogState | null>(null);
  // Asked up front for an organisation that has not confirmed yet, rather
  // than only after a publish has been refused.
  // Only for someone who can act on it: for everyone else the line above the
  // grid says why prices are locked, without a dialog on every visit.
  const [confirmOpen, setConfirmOpen] = React.useState(
    !rates.confirmed && rates.canConfirm,
  );
  const draft = useAriDraft();
  // A draft is lost by walking away: links out of the grid and tab closes ask first.
  useUnsavedChangesGuard(draft.count > 0);
  // View-only roles browse the grid and its details but stage nothing.
  const { canEdit } = useEditAccess();
  const mayAddRatePlan = canAddRatePlan ?? canEdit;
  const [publishing, setPublishing] = React.useState(false);
  // Prices in the draft that move a lot: asked about before anything is published.
  const [question, setQuestion] = React.useState<PriceQuestion | null>(null);
  const [range, setRange] = React.useState<RangeSelection | null>(null);
  /**
   * Where the next shift-click measures from.
   *
   * State rather than a ref: it is reset in the same render-phase sync that
   * drops the selection when new data arrives, and a ref cannot be written
   * during render.
   */
  const [anchor, setAnchor] = React.useState<{
    planId: string;
    col: number;
  } | null>(null);

  /**
   * Plain click moves the anchor; shift-click spans from it.
   *
   * The anchor is per rate plan, so shift-clicking on a different row starts
   * that row's range rather than drawing a rectangle across two plans that
   * have nothing to do with each other.
   */
  const selectRange = (
    room: RoomTypeRow,
    plan: RatePlanRow,
    col: number,
    extend: boolean,
  ) => {
    if (!canEdit) return;
    if (extend && anchor && anchor.planId === plan.id) {
      setRange({
        room,
        plan,
        startIndex: Math.min(anchor.col, col),
        endIndex: Math.max(anchor.col, col),
      });
      return;
    }
    setAnchor({ planId: plan.id, col });
    setRange(null);
  };

  // A selection is a snapshot of a room and a cell from the data it was made
  // against. Once new data arrives the panel would be describing dates that are
  // no longer on screen, so drop it — the remount used to do this for us.
  const [renderedData, setRenderedData] = React.useState(data);
  if (renderedData !== data) {
    setRenderedData(data);
    setSelection(null);
    setRange(null);
    setAnchor(null);
  }

  /**
   * The version of every window loaded while drafting. The draft survives
   * stepping through weeks, so a publish must be checked against each week
   * its edits were made on, not only the one on screen.
   */
  const visibleWindow: VersionedWindow = {
    from: data.dates[0] ?? startDate,
    to: data.dates[data.dates.length - 1] ?? startDate,
    version: data.version,
  };
  const [loadedWindows, setLoadedWindows] = React.useState<VersionedWindow[]>(() => [visibleWindow]);
  const nextWindows = recordWindow(loadedWindows, visibleWindow, draft.count > 0);
  if (nextWindows !== loadedWindows) setLoadedWindows(nextWindows);

  /**
   * Publish the draft.
   *
   * The window and version travel with it: the server refuses the write
   * outright if these dates changed while the host was staging, rather than
   * letting one person's sweep silently overwrite another's.
   */
  const publish = async (confirmKey?: string) => {
    // Nothing is staged on a managed hotel, and nothing may be sent from it.
    if (draft.count === 0 || publishing || managed) return;
    setPublishing(true);
    const outcome = await runAction(
      () =>
        publishAriChanges({
          propertyId: data.propertyId,
          // Every window holding a staged date, each with its own version.
          // Should one be missing, the server refuses rather than guessing.
          windows: windowsForDates(loadedWindows, changeDates(draft.changes)),
          changes: draft.changes,
          confirmKey,
        }),
      { onSettled: () => setPublishing(false) },
    );
    if (!outcome.ok) {
      toast.error("Could not publish. Your changes are still here — try again.");
      return;
    }
    const result = outcome.value;

    if (!result.ok) {
      // The draft is kept: once confirmed, the same publish goes through.
      const asked = priceQuestion(result);
      setQuestion(asked);
      if (asked) return;
      if (result.code === RATES_CONFIRMATION_REQUIRED) setConfirmOpen(true);
      else toast.error(result.error);
      return;
    }

    // Only now: a draft cleared before the write lands leaves the host with
    // nothing to retry and no record of what they had queued.
    draft.discard();
    setQuestion(null);
    setSelection(null);
    toast.success(
      `Published ${draft.count} change${draft.count === 1 ? "" : "s"}.`,
    );
    startTransition(() => router.refresh());
  };

  const updateParams = (next: Record<string, string>) => {
    const params = new URLSearchParams(searchParams.toString());
    for (const [key, value] of Object.entries(next)) params.set(key, value);
    startTransition(() => router.push(`?${params.toString()}`, { scroll: false }));
  };

  const shiftDays = (days: number) => {
    const date = new Date(`${startDate}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    updateParams({ start: date.toISOString().split("T")[0] });
  };

  const visibleRooms = React.useMemo(() => {
    let rooms: RoomTypeRow[] = data.rooms.filter(
      (room) => !hiddenRoomIds.has(room.id),
    );
    if (issuesOnly) rooms = rooms.filter(roomHasIssues);
    return rooms;
  }, [data.rooms, hiddenRoomIds, issuesOnly]);

  const filteredData = React.useMemo(
    () => ({ ...data, rooms: visibleRooms }),
    [data, visibleRooms],
  );

  const toggleRoom = (roomId: string) =>
    setExpandedRooms((current) => {
      const next = new Set(current);
      if (next.has(roomId)) next.delete(roomId);
      else next.add(roomId);
      return next;
    });

  const toggleRoomFilter = (roomId: string) =>
    setHiddenRoomIds((current) => {
      const next = new Set(current);
      if (next.has(roomId)) next.delete(roomId);
      else next.add(roomId);
      return next;
    });

  const clearFilters = () => {
    setHiddenRoomIds(new Set());
    setIssuesOnly(false);
  };

  // Panel routes into a modal: close the panel first so focus does not end up
  // trapped between two overlapping Radix dialogs.
  const openDialog = (kind: DialogState["kind"], prefill: EditPrefill = {}) => {
    if (!(kind === "rate-plan" ? mayAddRatePlan : canEdit)) return;
    setSelection(null);
    setDialog({ kind, prefill });
  };

  return (
    <AriManagedProvider value={managed}>
      <PageHeader
        title="Rates & availability"
        description="Set what each room costs and how many you sell, night by night."
        className="px-4 pb-4 lg:px-6"
        actions={
          managed ? (
            <StatusBadge tone="neutral" dot={false}>
              <Lock className="size-3" aria-hidden />
              Managed by SiteMinder
            </StatusBadge>
          ) : undefined
        }
      />
      <div className="hidden min-h-0 flex-1 flex-col lg:flex">
        <AriToolbar
          startDate={data.dates[0] ?? startDate}
          endDate={data.dates[data.dates.length - 1] ?? startDate}
          windowDays={windowDays}
          stayLength={data.stayLength}
          rooms={data.rooms}
          hiddenRoomIds={hiddenRoomIds}
          issuesOnly={issuesOnly}
          pending={pending}
          onShift={shiftDays}
          onToday={() => updateParams({ start: data.today ?? browserToday() })}
          onWindowChange={(days) => updateParams({ days: String(days) })}
          onStayLengthChange={(nights) =>
            updateParams({ stay: String(nights) })
          }
          onToggleRoomFilter={toggleRoomFilter}
          onIssuesOnlyChange={setIssuesOnly}
          onClearFilters={clearFilters}
          onOpenDialog={(kind) => openDialog(kind)}
          canAddRatePlan={mayAddRatePlan}
          draftCount={draft.count}
          publishing={publishing}
          onPublish={() => void publish()}
          onDiscard={draft.discard}
        />

        {/*
          No bottom padding: the legend is pinned to the bottom of the grid and
          reads as its edge, so padding under it would only push it off the
          floor it is supposed to sit on.
        */}
        <div className="flex min-h-0 flex-1 flex-col px-4 pt-4 lg:px-6 lg:pt-6">
          <div className="flex items-center justify-between gap-4 pb-2">
            <p className="text-muted-foreground text-xs">
              {managed && rates.confirmed ? (
                <>
                  SiteMinder sets these prices, rooms to sell and restrictions. Change them in SiteMinder. All rates
                  include VAT, plus tourist tax from your rules.{" "}
                  <Link
                    href="/dashboard/listings/channel-manager"
                    className="text-foreground underline underline-offset-2 hover:no-underline"
                  >
                    Channel manager
                  </Link>
                </>
              ) : rates.confirmed ? (
                "All rates include VAT. Guests pay the price shown here, plus tourist tax from your rules."
              ) : (
                <>
                  Prices are locked until your organisation confirms that its
                  rates include VAT.{" "}
                  <Button
                    type="button"
                    variant="link"
                    className="h-auto p-0 text-xs text-foreground underline underline-offset-2 hover:no-underline"
                    onClick={() => setConfirmOpen(true)}
                  >
                    Review
                  </Button>
                </>
              )}
            </p>
            <PriceHistorySheet managed={managed !== null} />
          </div>
          <AriGrid
            data={filteredData}
            expandedRooms={expandedRooms}
            onToggleRoom={toggleRoom}
            onSelect={setSelection}
            draftEditFor={draft.editFor}
            onRangeSelect={selectRange}
            rangeSelection={range}
            selection={selection}
          />
        </div>
      </div>

      <RangeActionBar
        range={range}
        onClear={() => setRange(null)}
        onStage={(edits) => {
          draft.stage(edits);
          setRange(null);
        }}
      />

      <DesktopOnlyNotice />

      <AriDetailPanel
        selection={selection}
        stayLength={data.stayLength}
        onClose={() => setSelection(null)}
        onEditAvailability={(prefill) => openDialog("availability", prefill)}
        onEditRestrictions={(prefill) => openDialog("restrictions", prefill)}
        onReopen={(prefill) => openDialog("reopen", prefill)}
        onEditBaseRate={(prefill) => openDialog("base-rate", prefill)}
        onStage={canEdit ? draft.stage : () => {}}
      />

      <RatesConfirmationDialog
        open={confirmOpen}
        propertyId={data.propertyId}
        canConfirm={rates.canConfirm}
        hasOrganisation={rates.hasOrganisation}
        onClose={() => setConfirmOpen(false)}
        onConfirmed={() => {
          setConfirmOpen(false);
          toast.success("Confirmed. You can set prices now.");
          startTransition(() => router.refresh());
        }}
      />

      <PriceChangeDialog
        question={question}
        action="Publish"
        pending={publishing}
        onCancel={() => setQuestion(null)}
        onConfirm={(q) => void publish(q.confirmKey)}
      />

      <AriEditDialogs
        state={dialog}
        data={data}
        onClose={() => setDialog(null)}
      />
    </AriManagedProvider>
  );
}

/** The browser's local date: only for the demo grid, which has no property. */
function browserToday(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().split("T")[0];
}

/**
 * Deliberately not responsive. A 14-column grid squeezed onto a phone is worse
 * than no grid — it invites mis-taps on the one screen where a wrong edit
 * closes real inventory. Say so plainly instead of degrading.
 */
function DesktopOnlyNotice() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center lg:hidden">
      <Monitor className="size-8 text-muted-foreground" aria-hidden />
      <h2 className="font-medium">Open this on a desktop</h2>
      <p className="max-w-sm text-muted-foreground text-sm">
        Rates &amp; availability is a wide, dense grid built for a large screen.
        Open it on a desktop to manage your rates.
      </p>
    </div>
  );
}
