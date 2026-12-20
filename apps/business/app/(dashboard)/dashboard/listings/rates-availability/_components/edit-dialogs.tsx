"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { centsToInput, parseEuroInput } from "@openbookings/pricing/money";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  clearRestrictions,
  createRatePlan,
  setBaseRate,
  setAvailability,
  setRestriction,
  type ActionResult,
} from "../_lib/actions";
import type { AriGridData, EditPrefill, RatePlanRow, RoomTypeRow } from "../_lib/types";
import { RateInclusiveNotice } from "./rate-inclusive-notice";
import {
  NonRefundableConfirmDialog,
  NonRefundableHint,
  NonRefundableNote,
} from "../../_components/non-refundable-check";
import { PriceChangeDialog, priceQuestion, type PriceQuestion } from "../../_components/price-change-dialog";
import {
  nonRefundableStanding,
  nonRefundableWarnings,
  type GuardRate,
  type NonRefundableWarning,
} from "../../rooms/_lib/refundable-guard";

/**
 * The three bulk-edit modals, plus the reopen path off the detail panel.
 *
 * Every one follows the same shape: pick a room type (and rate plan where it
 * applies), pick a date range, set a value, apply across the range. That is
 * what hosts actually do — per-cell editing is a refinement, not the flow —
 * and it keeps all mutation in one place instead of scattered through the
 * grid.
 */

type DialogKind =
  | "availability"
  | "restrictions"
  | "rate-plan"
  | "reopen"
  | "base-rate";

interface DialogState {
  kind: DialogKind;
  prefill: EditPrefill;
}

// ─────────────────────────────────────────────
// Shared form scaffolding
// ─────────────────────────────────────────────

function useAction(onDone: () => void) {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Annex B B.4: a price the server wants confirmed. Not an error: the host
  // is asked, and answers with "Save anyway" or a lower price.
  const [warnings, setWarnings] = React.useState<NonRefundableWarning[] | null>(null);
  // Likewise a price that moves a lot.
  const [question, setQuestion] = React.useState<PriceQuestion | null>(null);

  const run = async (action: () => Promise<ActionResult>) => {
    setPending(true);
    setError(null);
    try {
      const result = await action();
      setWarnings(!result.ok && result.code === "non_refundable" ? (result.warnings ?? null) : null);
      const asked = priceQuestion(result);
      setQuestion(asked);
      if (result.ok) onDone();
      else if (result.code !== "non_refundable" && !asked) setError(result.error);
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setPending(false);
    }
  };

  return {
    pending,
    error,
    run,
    warnings,
    clearWarnings: () => setWarnings(null),
    question,
    clearQuestion: () => setQuestion(null),
  };
}

function guardRate(p: RatePlanRow): GuardRate {
  return {
    id: p.id,
    name: p.name,
    isActive: p.isActive,
    isRefundable: p.isRefundable,
    barCents: p.barCents,
    meals: p.meals,
  };
}

/**
 * Under a base-rate field: how `next` (the plan with the price as typed)
 * stands against the room's other plans. The amber note when a Non-refundable
 * plan would cost as much as or more than its comparable refundable plan, the
 * quiet hint when it is cheaper but short of our recommendation, else nothing.
 */
function NonRefundablePriceCheck({ room, next }: { room: RoomTypeRow | undefined; next: GuardRate | null }) {
  if (!room || !next) return null;
  const rates = room.ratePlans.map(guardRate);
  const [warning] = nonRefundableWarnings(rates, next);
  if (warning) return <NonRefundableNote warning={warning} own={warning.rateId === next.id} />;
  const standing = nonRefundableStanding(rates, next);
  if (standing?.check.kind === "below" && !standing.check.meetsRecommendation && standing.comparableName) {
    return (
      <NonRefundableHint
        comparableName={standing.comparableName}
        lessCents={standing.check.lessCents}
        recommendedMaxCents={standing.check.recommendedMaxCents}
      />
    );
  }
  return null;
}

/** The typed price in cents, or null while it isn't one. */
function typedCents(text: string): number | null {
  const parsed = parseEuroInput(text);
  return parsed.ok && parsed.cents > 0 ? parsed.cents : null;
}

function DateRangeFields({
  startDate,
  endDate,
  onChange,
}: {
  startDate: string;
  endDate: string;
  onChange: (next: { startDate: string; endDate: string }) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="space-y-1.5">
        <Label htmlFor="ari-start">From</Label>
        <Input
          id="ari-start"
          type="date"
          value={startDate}
          onChange={(e) => onChange({ startDate: e.target.value, endDate })}
          required
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="ari-end">To</Label>
        <Input
          id="ari-end"
          type="date"
          value={endDate}
          min={startDate}
          onChange={(e) => onChange({ startDate, endDate: e.target.value })}
          required
        />
      </div>
    </div>
  );
}

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-(--red-9) text-sm">
      {message}
    </p>
  );
}

function SubmitButton({
  pending,
  children,
}: {
  pending: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button type="submit" disabled={pending}>
      {pending && <Loader2 className="size-4 animate-spin" />}
      {children}
    </Button>
  );
}

/** Numeric input that models "unset" as an empty string rather than 0. */
function useNullableNumber(initial: number | null = null) {
  const [value, setValue] = React.useState(
    initial === null ? "" : String(initial),
  );
  const parsed = value.trim() === "" ? null : Number(value);
  return {
    value,
    setValue,
    parsed: parsed === null || Number.isNaN(parsed) ? null : parsed,
  };
}

// ─────────────────────────────────────────────
// Edit availability
// ─────────────────────────────────────────────

function EditAvailabilityDialog({
  rooms,
  prefill,
  onDone,
}: {
  rooms: RoomTypeRow[];
  prefill: EditPrefill;
  onDone: () => void;
}) {
  const [roomId, setRoomId] = React.useState(prefill.roomId ?? rooms[0]?.id ?? "");
  const [range, setRange] = React.useState({
    startDate: prefill.startDate ?? "",
    endDate: prefill.endDate ?? prefill.startDate ?? "",
  });
  const override = useNullableNumber();
  const totalRooms = useNullableNumber();
  const [blocked, setBlocked] = React.useState("0");
  const [note, setNote] = React.useState("");
  const { pending, error, run } = useAction(onDone);

  const room = rooms.find((r) => r.id === roomId);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void run(() =>
          setAvailability({
            roomId,
            startDate: range.startDate,
            endDate: range.endDate,
            availableOverride: override.parsed,
            blockedRooms: Number(blocked) || 0,
            totalRooms: totalRooms.parsed,
            note: note.trim() === "" ? null : note.trim(),
          }),
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>Edit availability</DialogTitle>
        <DialogDescription>
          Availability belongs to the room type. Changes here apply to every
          rate plan on it.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-4 py-4">
        <div className="space-y-1.5">
          <Label htmlFor="ari-room">Room type</Label>
          <Select value={roomId} onValueChange={setRoomId}>
            <SelectTrigger id="ari-room" className="w-full">
              <SelectValue placeholder="Select a room type" />
            </SelectTrigger>
            <SelectContent>
              {rooms.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.name} · {r.totalUnits} unit{r.totalUnits === 1 ? "" : "s"}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <DateRangeFields {...range} onChange={setRange} />

        <Separator />

        <div className="space-y-1.5">
          <Label htmlFor="ari-blocked">Blocked units</Label>
          <Input
            id="ari-blocked"
            type="number"
            min={0}
            max={room?.totalUnits}
            value={blocked}
            onChange={(e) => setBlocked(e.target.value)}
          />
          <p className="text-muted-foreground text-xs">
            Rooms held back for maintenance or owner use. They only count when
            no room number is set for the night.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="ari-override">Availability override</Label>
          <Input
            id="ari-override"
            type="number"
            min={0}
            placeholder="Leave empty to use the normal count"
            value={override.value}
            onChange={(e) => override.setValue(e.target.value)}
          />
          <p className="text-muted-foreground text-xs">
            How many rooms exist on these nights. Bookings and guests who are
            paying come off it automatically. Clearing it goes back to the
            room&apos;s normal count minus blocked rooms.
          </p>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="ari-total">Capacity override</Label>
          <Input
            id="ari-total"
            type="number"
            min={0}
            placeholder={
              room ? `Defaults to ${room.totalUnits}` : "Defaults to room total"
            }
            value={totalRooms.value}
            onChange={(e) => totalRooms.setValue(e.target.value)}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="ari-note">Note</Label>
          <Input
            id="ari-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional — shown in the detail panel"
          />
        </div>

        <FormError message={error} />
      </div>

      <DialogFooter>
        <SubmitButton pending={pending}>Apply to range</SubmitButton>
      </DialogFooter>
    </form>
  );
}

// ─────────────────────────────────────────────
// Edit restrictions
// ─────────────────────────────────────────────

function EditRestrictionsDialog({
  rooms,
  prefill,
  onDone,
}: {
  rooms: RoomTypeRow[];
  prefill: EditPrefill;
  onDone: () => void;
}) {
  const allPlans = rooms.flatMap((room) =>
    room.ratePlans.map((plan) => ({ room, plan })),
  );
  const [ratePlanId, setRatePlanId] = React.useState(
    prefill.ratePlanId ?? allPlans[0]?.plan.id ?? "",
  );
  const [range, setRange] = React.useState({
    startDate: prefill.startDate ?? "",
    endDate: prefill.endDate ?? prefill.startDate ?? "",
  });
  const [isClosed, setIsClosed] = React.useState(false);
  const [cta, setCta] = React.useState(false);
  const [ctd, setCtd] = React.useState(false);
  const minStay = useNullableNumber();
  const maxStay = useNullableNumber();
  const [note, setNote] = React.useState("");
  const { pending, error, run } = useAction(onDone);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void run(() =>
          setRestriction({
            ratePlanId,
            startDate: range.startDate,
            endDate: range.endDate,
            isClosed,
            minStay: minStay.parsed,
            maxStay: maxStay.parsed,
            closedToArrival: cta,
            closedToDeparture: ctd,
            note: note.trim() === "" ? null : note.trim(),
          }),
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>Edit restrictions</DialogTitle>
        <DialogDescription>
          Restrictions apply to one rate plan. Stay rules you set here replace
          the ones already on these dates. To make a room type unsellable
          across all its plans, edit availability instead.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-4 py-4">
        <div className="space-y-1.5">
          <Label htmlFor="ari-plan">Rate plan</Label>
          <Select value={ratePlanId} onValueChange={setRatePlanId}>
            <SelectTrigger id="ari-plan" className="w-full">
              <SelectValue placeholder="Select a rate plan" />
            </SelectTrigger>
            <SelectContent>
              {allPlans.map(({ room, plan }) => (
                <SelectItem key={plan.id} value={plan.id}>
                  {room.name} · {plan.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <DateRangeFields {...range} onChange={setRange} />

        <Separator />

        <div className="flex items-start gap-3">
          <Checkbox
            id="ari-closed"
            checked={isClosed}
            onCheckedChange={(v) => setIsClosed(v === true)}
          />
          <div className="space-y-0.5">
            <Label htmlFor="ari-closed">Close this rate plan</Label>
            <p className="text-muted-foreground text-xs">
              Makes it unbookable for the range even when rooms are available.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="ari-min">Minimum stay</Label>
            <Input
              id="ari-min"
              type="number"
              min={1}
              placeholder="Plan default"
              value={minStay.value}
              onChange={(e) => minStay.setValue(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ari-max">Maximum stay</Label>
            <Input
              id="ari-max"
              type="number"
              min={1}
              placeholder="No maximum"
              value={maxStay.value}
              onChange={(e) => maxStay.setValue(e.target.value)}
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Checkbox
            id="ari-cta"
            checked={cta}
            onCheckedChange={(v) => setCta(v === true)}
          />
          <Label htmlFor="ari-cta">Closed to arrival</Label>
        </div>
        <div className="flex items-center gap-3">
          <Checkbox
            id="ari-ctd"
            checked={ctd}
            onCheckedChange={(v) => setCtd(v === true)}
          />
          <Label htmlFor="ari-ctd">Closed to departure</Label>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="ari-rnote">Note</Label>
          <Input
            id="ari-rnote"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional — shown in the detail panel"
          />
        </div>

        <FormError message={error} />
      </div>

      <DialogFooter>
        <SubmitButton pending={pending}>Apply to range</SubmitButton>
      </DialogFooter>
    </form>
  );
}

// ─────────────────────────────────────────────
// Reopen (from the detail panel's Closed bar)
// ─────────────────────────────────────────────

function ReopenDialog({
  rooms,
  prefill,
  onDone,
}: {
  rooms: RoomTypeRow[];
  prefill: EditPrefill;
  onDone: () => void;
}) {
  const [range, setRange] = React.useState({
    startDate: prefill.startDate ?? "",
    endDate: prefill.endDate ?? prefill.startDate ?? "",
  });
  const { pending, error, run } = useAction(onDone);
  const ratePlanId = prefill.ratePlanId ?? "";
  const plan = rooms
    .flatMap((r) => r.ratePlans)
    .find((p) => p.id === ratePlanId);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void run(() =>
          clearRestrictions({
            ratePlanId,
            startDate: range.startDate,
            endDate: range.endDate,
            scope: "closures",
          }),
        );
      }}
    >
      <DialogHeader>
        <DialogTitle>Reopen {plan?.name ?? "rate plan"}</DialogTitle>
        <DialogDescription>
          Opens these dates only; other closed dates stay closed. Stay
          restrictions stay in place.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-4 py-4">
        <DateRangeFields {...range} onChange={setRange} />
        <FormError message={error} />
      </div>

      <DialogFooter>
        <SubmitButton pending={pending}>Reopen dates</SubmitButton>
      </DialogFooter>
    </form>
  );
}

// ─────────────────────────────────────────────
// Add rate plan
// ─────────────────────────────────────────────

function AddRatePlanDialog({
  rooms,
  currency,
  prefill,
  onDone,
}: {
  rooms: RoomTypeRow[];
  currency: string;
  prefill: EditPrefill;
  onDone: () => void;
}) {
  const [roomId, setRoomId] = React.useState(prefill.roomId ?? rooms[0]?.id ?? "");
  const [name, setName] = React.useState("");
  const [bar, setBar] = React.useState("");
  const [refundable, setRefundable] = React.useState(true);
  const [minStay, setMinStay] = React.useState("1");
  const maxStay = useNullableNumber();
  const { pending, error, run, warnings, clearWarnings } = useAction(onDone);
  const room = rooms.find((r) => r.id === roomId);
  const cents = typedCents(bar);
  // As createRatePlan writes it: on sale at once, no meals.
  const next: GuardRate | null =
    cents === null
      ? null
      : {
          id: "new",
          name: name.trim() || "This rate",
          isActive: true,
          isRefundable: refundable,
          barCents: cents,
          meals: { breakfast: false, lunch: false, dinner: false },
        };

  const create = (price: string, confirmed: boolean) =>
    run(() =>
      createRatePlan({
        roomId,
        name: name.trim(),
        // As typed ("89,50"): the server reads it into cents.
        bar: price,
        // The server accepts EUR only; every price on the platform is in euros.
        currency: "EUR",
        isRefundable: refundable,
        minStay: Number(minStay) || 1,
        maxStay: maxStay.parsed,
        confirmed,
      }),
    );

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void create(bar, false);
      }}
    >
      <DialogHeader>
        <DialogTitle>Add rate plan</DialogTitle>
        <DialogDescription>
          A new rate plan draws from its room type&apos;s existing inventory —
          it does not add units.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-4 py-4">
        <div className="space-y-1.5">
          <Label htmlFor="ari-plan-room">Room type</Label>
          <Select value={roomId} onValueChange={setRoomId}>
            <SelectTrigger id="ari-plan-room" className="w-full">
              <SelectValue placeholder="Select a room type" />
            </SelectTrigger>
            <SelectContent>
              {rooms.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="ari-plan-name">Name</Label>
          <Input
            id="ari-plan-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Non-refundable"
            required
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="ari-plan-bar">Base rate ({currency})</Label>
          <Input
            id="ari-plan-bar"
            inputMode="decimal"
            value={bar}
            onChange={(e) => setBar(e.target.value)}
            required
            aria-describedby="ari-plan-bar-basis"
          />
          <div id="ari-plan-bar-basis">
            <RateInclusiveNotice />
          </div>
          <NonRefundablePriceCheck room={room} next={next} />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="ari-plan-min">Minimum stay</Label>
            <Input
              id="ari-plan-min"
              type="number"
              min={1}
              value={minStay}
              onChange={(e) => setMinStay(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ari-plan-max">Maximum stay</Label>
            <Input
              id="ari-plan-max"
              type="number"
              min={1}
              placeholder="No maximum"
              value={maxStay.value}
              onChange={(e) => maxStay.setValue(e.target.value)}
            />
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Checkbox
            id="ari-plan-refundable"
            checked={refundable}
            onCheckedChange={(v) => setRefundable(v === true)}
          />
          <Label htmlFor="ari-plan-refundable">
            Refundable (follows your property&apos;s cancellation policy)
          </Label>
        </div>

        <FormError message={error} />
      </div>

      <DialogFooter>
        <SubmitButton pending={pending}>Create rate plan</SubmitButton>
      </DialogFooter>

      <NonRefundableConfirmDialog
        warnings={warnings}
        ownRateId="new"
        pending={pending}
        onCancel={clearWarnings}
        onSaveAnyway={() => void create(bar, true)}
        onUsePrice={(price) => {
          setBar(centsToInput(price));
          void create(centsToInput(price), false);
        }}
      />
    </form>
  );
}

// ─────────────────────────────────────────────
// Base rate (from the detail panel)
// ─────────────────────────────────────────────

function BaseRateDialog({
  rooms,
  currency,
  prefill,
  onDone,
}: {
  rooms: RoomTypeRow[];
  currency: string;
  prefill: EditPrefill;
  onDone: () => void;
}) {
  const plan = rooms.flatMap((r) => r.ratePlans).find((p) => p.id === prefill.ratePlanId);
  const [bar, setBar] = React.useState(plan && plan.barCents > 0 ? centsToInput(plan.barCents) : "");
  const { pending, error, run, warnings, clearWarnings, question, clearQuestion } = useAction(onDone);
  // What the host said yes to for the price being saved: both questions may
  // come, one after the other, and the second must not ask the first again.
  const agreed = React.useRef<{ confirmed?: boolean; confirmKey?: string }>({});
  const room = rooms.find((r) => r.ratePlans.some((p) => p.id === plan?.id));
  const cents = typedCents(bar);
  const next = plan && cents !== null ? { ...guardRate(plan), barCents: cents } : null;

  const save = (price: string, yes: { confirmed?: boolean; confirmKey?: string } | null) => {
    agreed.current = yes === null ? {} : { ...agreed.current, ...yes };
    return run(() => setBaseRate({ ratePlanId: plan?.id ?? "", bar: price, ...agreed.current }));
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save(bar, null);
      }}
    >
      <DialogHeader>
        <DialogTitle>Base rate · {plan?.name ?? "rate plan"}</DialogTitle>
        <DialogDescription>
          The nightly price on every date without its own price. Dates you have
          priced individually keep their price.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-4 py-4">
        <div className="space-y-1.5">
          <Label htmlFor="ari-base-rate">Base rate ({currency})</Label>
          <Input
            id="ari-base-rate"
            inputMode="decimal"
            value={bar}
            onChange={(e) => setBar(e.target.value)}
            required
            aria-describedby="ari-base-rate-basis"
          />
          <div id="ari-base-rate-basis">
            <RateInclusiveNotice />
          </div>
          <NonRefundablePriceCheck room={room} next={next} />
        </div>
        <FormError message={error} />
      </div>

      <DialogFooter>
        <SubmitButton pending={pending}>Save base rate</SubmitButton>
      </DialogFooter>

      <NonRefundableConfirmDialog
        warnings={warnings}
        ownRateId={plan?.id ?? null}
        pending={pending}
        onCancel={clearWarnings}
        onSaveAnyway={() => void save(bar, { confirmed: true })}
        onUsePrice={(price) => {
          setBar(centsToInput(price));
          void save(centsToInput(price), null);
        }}
      />
      <PriceChangeDialog
        question={question}
        action="Save base rate"
        pending={pending}
        onCancel={clearQuestion}
        onConfirm={(q) => void save(bar, { confirmKey: q.confirmKey, ...(q.warnings ? { confirmed: true } : {}) })}
      />
    </form>
  );
}

// ─────────────────────────────────────────────
// Host
// ─────────────────────────────────────────────

export function AriEditDialogs({
  state,
  data,
  onClose,
}: {
  state: DialogState | null;
  data: AriGridData;
  onClose: () => void;
}) {
  return (
    <Dialog open={state !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {state?.kind === "availability" && (
          <EditAvailabilityDialog
            rooms={data.rooms}
            prefill={state.prefill}
            onDone={onClose}
          />
        )}
        {state?.kind === "restrictions" && (
          <EditRestrictionsDialog
            rooms={data.rooms}
            prefill={state.prefill}
            onDone={onClose}
          />
        )}
        {state?.kind === "reopen" && (
          <ReopenDialog
            rooms={data.rooms}
            prefill={state.prefill}
            onDone={onClose}
          />
        )}
        {state?.kind === "base-rate" && (
          <BaseRateDialog
            rooms={data.rooms}
            currency={data.currency}
            prefill={state.prefill}
            onDone={onClose}
          />
        )}
        {state?.kind === "rate-plan" && (
          <AddRatePlanDialog
            rooms={data.rooms}
            currency={data.currency}
            prefill={state.prefill}
            onDone={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export type { DialogState };
