"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { LifecycleResult } from "@openbookings/db/booking-lifecycle";
import { formatCents, parseEuroInput } from "@openbookings/pricing/money";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Ban, HandCoins, LogIn, LogOut, RotateCw, UserX } from "lucide-react";
import { ContactSupportLink } from "@/components/support/get-help-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  hostCancelRooms,
  hostGoodwillRefund,
  hostMarkCheckedIn,
  hostMarkNoShow,
  hostPreviewEarlyDeparture,
  hostPreviewNoShow,
  hostRecordEarlyDeparture,
  hostRetryRefunds,
} from "@/lib/reservations/actions";
import { cancelRefundCents } from "@/lib/reservations/refund-left";
import type { HostReservation } from "@/lib/reservations/shape";
import { runAction } from "@/lib/run-action";
import { bookingLink } from "@/lib/support/references";

/** "€12.50": a refund amount in cents, always with cents. */
const refundText = (cents: number) => formatCents(cents, { whole: "always-decimals" });
const nightLabel = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

const ERRORS: Record<string, string> = {
  not_allowed: "That isn't possible for this booking right now.",
  already_cancelled: "Already cancelled.",
  not_found: "Booking not found.",
  nothing_to_refund: "There is nothing left to refund on this booking.",
  invalid_amount: "Enter an amount greater than zero.",
  refund_in_progress: "A refund for this booking is still being processed. Try again in a few minutes.",
};
const REFUND_FAILED =
  "Done, but the refund didn't go through. Use Retry refund, or contact support if it keeps failing.";

type Pending = { kind: "no_show" } | { kind: "cancel" } | { kind: "early_departure" } | { kind: "goodwill" };

/**
 * The actions a host can take on one booking, offered only when the booking's
 * state allows them (`reservation.actions`, worked out on the server). Every
 * action that moves money, or can't be undone, asks first.
 */
export function HostBookingActions({
  reservation,
  onContactSupport,
}: {
  reservation: HostReservation;
  /** Closes the panel this sits in: support can't be used over it. */
  onContactSupport: () => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [pending, setPending] = React.useState<Pending | null>(null);
  const can = (a: HostReservation["actions"][number]) => reservation.actions.includes(a);

  async function perform(act: () => Promise<LifecycleResult>, success: string) {
    setBusy(true);
    const outcome = await runAction(act, { onSettled: () => setBusy(false) });
    if (!outcome.ok) {
      toast.error("Nothing changed", { description: outcome.message });
      return;
    }
    const result = outcome.value;
    if (!result.ok) {
      toast.error(ERRORS[result.error] ?? "Something went wrong.");
      return;
    }
    if (result.refunds.some((r) => r.status === "failed")) toast.warning(REFUND_FAILED);
    else toast.success(success);
    setPending(null);
    router.refresh();
  }

  const canRetry = reservation.refundIssue && reservation.canRetryRefunds;
  const canGoodwill = can("goodwill_refund") && reservation.refundLeft.roomPriceCents + reservation.refundLeft.touristTaxCents > 0;
  // The one thing due now leads: checking the guest in, else a refund that
  // didn't go through. The rest are outline icons; Cancel sits apart.
  const primary = can("mark_checked_in") ? "check_in" : canRetry ? "retry" : null;

  const actions: Array<{ key: string; label: string; icon: React.ReactNode; onClick: () => void }> = [];
  if (can("mark_checked_in")) {
    actions.push({
      key: "check_in",
      label: "Check in",
      icon: <LogIn />,
      onClick: () => perform(() => hostMarkCheckedIn(reservation.id), "Marked as checked in"),
    });
  }
  if (canRetry) {
    actions.push({
      key: "retry",
      label: "Retry refund",
      icon: <RotateCw />,
      onClick: () => perform(() => hostRetryRefunds(reservation.id), "Refund sent"),
    });
  }
  if (can("mark_no_show")) {
    actions.push({ key: "no_show", label: "Mark as no-show", icon: <UserX />, onClick: () => setPending({ kind: "no_show" }) });
  }
  if (can("record_early_departure")) {
    actions.push({ key: "early", label: "Guest left early", icon: <LogOut />, onClick: () => setPending({ kind: "early_departure" }) });
  }
  if (canGoodwill) {
    actions.push({ key: "goodwill", label: "Refund booking", icon: <HandCoins />, onClick: () => setPending({ kind: "goodwill" }) });
  }
  // The primary one goes first.
  actions.sort((x, y) => Number(y.key === primary) - Number(x.key === primary));

  if (actions.length === 0 && !can("cancel")) return null;

  return (
    <TooltipProvider delayDuration={200}>
      <div className="flex w-full items-center gap-2">
        {actions.map((action) => (
          <IconAction
            key={action.key}
            label={action.label}
            variant={action.key === primary ? "default" : "outline"}
            disabled={busy}
            onClick={action.onClick}
          >
            {action.icon}
          </IconAction>
        ))}
        {can("cancel") && (
          <IconAction
            label="Cancel booking"
            variant="outline"
            className="ml-auto border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
            disabled={busy}
            onClick={() => setPending({ kind: "cancel" })}
          >
            <Ban />
          </IconAction>
        )}

        <AlertDialog open={pending !== null} onOpenChange={(open) => !open && !busy && setPending(null)}>
          <AlertDialogContent>
            {pending?.kind === "no_show" && <NoShow reservation={reservation} busy={busy} perform={perform} />}
            {pending?.kind === "cancel" && <CancelRooms reservation={reservation} busy={busy} perform={perform} />}
            {pending?.kind === "early_departure" && (
              <EarlyDeparture reservation={reservation} busy={busy} perform={perform} />
            )}
            {pending?.kind === "goodwill" &&
              (reservation.refundCancels ? (
                <CancelRooms
                  reservation={reservation}
                  busy={busy}
                  perform={perform}
                  onContactSupport={() => {
                    setPending(null);
                    onContactSupport();
                  }}
                />
              ) : (
                <Goodwill reservation={reservation} busy={busy} perform={perform} />
              ))}
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </TooltipProvider>
  );
}

/** An icon-only action: the label is its tooltip and its accessible name. */
function IconAction({
  label,
  children,
  ...props
}: { label: string; children: React.ReactNode } & Omit<React.ComponentProps<typeof Button>, "size" | "aria-label">) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button size="icon" aria-label={label} {...props}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function Confirm(props: {
  title: string;
  body: string;
  action: string;
  destructive?: boolean;
  busy: boolean;
  disabled?: boolean;
  onConfirm: () => void;
  children?: React.ReactNode;
}) {
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>{props.title}</AlertDialogTitle>
        <AlertDialogDescription>{props.body}</AlertDialogDescription>
      </AlertDialogHeader>
      {props.children}
      <AlertDialogFooter>
        <AlertDialogCancel disabled={props.busy}>Keep as is</AlertDialogCancel>
        <Button
          variant={props.destructive ? "destructive" : "default"}
          disabled={props.busy || props.disabled}
          onClick={props.onConfirm}
        >
          {props.action}
        </Button>
      </AlertDialogFooter>
    </>
  );
}

type Perform = (act: () => Promise<LifecycleResult>, success: string) => Promise<void>;

/**
 * The room price is kept; the tourist tax goes back as the booking's rules say
 * (Annex B B.5.1). The button names the refund, once the server has worked it out.
 */
function NoShow({ reservation, busy, perform }: { reservation: HostReservation; busy: boolean; perform: Perform }) {
  const [refundCents, setRefundCents] = React.useState<number | null>(null);

  React.useEffect(() => {
    let live = true;
    void runAction(() => hostPreviewNoShow(reservation.id)).then((outcome) => {
      if (!live) return;
      if (!outcome.ok) return void toast.error("Couldn't work out the refund", { description: outcome.message });
      setRefundCents(outcome.value?.totalCents ?? 0);
    });
    return () => {
      live = false;
    };
  }, [reservation.id]);

  return (
    <Confirm
      title="Mark as no-show?"
      body={`${reservation.noShowLine} This can't be undone.`}
      action={refundCents ? `Mark no-show and refund ${refundText(refundCents)}` : "Mark no-show"}
      busy={busy}
      disabled={refundCents === null}
      onConfirm={() => perform(() => hostMarkNoShow(reservation.id), "Marked as no-show")}
    />
  );
}

/**
 * Annex B B.5.2: the hotel decides how much of the unused nights' room price
 * to refund, nothing by default. Their tourist tax follows the booking's rules.
 * A member without the refund grant records the departure only: the server
 * refuses an amount from them.
 */
function EarlyDeparture({ reservation, busy, perform }: { reservation: HostReservation; busy: boolean; perform: Perform }) {
  // Any night but the last: leaving after the last night is just checking out.
  const nights = reservation.rooms.find((r) => !r.cancelledAt)?.nights.slice(0, -1) ?? [];
  const [lastNight, setLastNight] = React.useState(nights[0] ?? "");
  const [amount, setAmount] = React.useState("");
  const canChoose = reservation.canChooseRoomRefund;
  // Blank = the least the booking's rules allow (nothing, unless it was booked under the old rules).
  const blank = amount.trim() === "";
  const typed = parseEuroInput(amount);
  const readable = blank || typed.ok;
  // Keyed by night and amount, so a stale answer for a previous pick is never shown.
  const [preview, setPreview] = React.useState<{
    key: string;
    totalCents: number;
    range: { minCents: number; maxCents: number } | null;
  } | null>(null);
  const key = `${lastNight}|${amount.trim()}`;
  const current = preview?.key === key ? preview : null;
  const range = current?.range ?? null;
  const inRange =
    range !== null && (blank || (typed.ok && typed.cents >= range.minCents && typed.cents <= range.maxCents));

  React.useEffect(() => {
    if (!lastNight || !readable) return;
    let live = true;
    const timer = setTimeout(() => {
      void runAction(() => hostPreviewEarlyDeparture(reservation.id, lastNight, amount)).then((outcome) => {
        if (!live) return;
        // No answer: the button stays disabled rather than offering a guessed refund.
        if (!outcome.ok) return void toast.error("Couldn't work out the refund", { description: outcome.message });
        setPreview({ key: `${lastNight}|${amount.trim()}`, totalCents: outcome.value?.totalCents ?? 0, range: outcome.value?.range ?? null });
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [reservation.id, lastNight, amount, readable]);

  return (
    <Confirm
      title="Guest left early?"
      body={
        canChoose
          ? "Pick the last night they stayed. You decide how much of the nights after it to refund. Their tourist tax goes back as the booking's rules say."
          : "Pick the last night they stayed. The guest gets back what the booking's rules say. A manager can refund more."
      }
      action={current && inRange ? `Record and refund ${refundText(current.totalCents)}` : "Record departure"}
      busy={busy}
      disabled={!lastNight || !current || !inRange}
      onConfirm={() =>
        perform(() => hostRecordEarlyDeparture(reservation.id, lastNight, amount), "Early departure recorded")
      }
    >
      <div className="flex flex-col gap-2">
        <Select value={lastNight} onValueChange={setLastNight}>
          <SelectTrigger aria-label="Last night stayed">
            <SelectValue placeholder="Last night stayed" />
          </SelectTrigger>
          <SelectContent>
            {nights.map((n) => (
              <SelectItem key={n} value={n}>
                Night of {nightLabel.format(new Date(`${n}T00:00:00Z`))}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canChoose && (
          <Input
            inputMode="decimal"
            placeholder={range && range.minCents > 0 ? `${refundText(range.minCents)} unless you refund more` : "Room price to refund, in € (optional)"}
            aria-label="Room price to refund in euros"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        )}
        {reservation.refundedCents > 0 && (
          <p className="text-xs text-muted-foreground">Already refunded: {refundText(reservation.refundedCents)}</p>
        )}
        {canChoose && range && (
          <p className="text-xs text-muted-foreground">
            {range.minCents > 0
              ? `Booked under the old rules: at least ${refundText(range.minCents)}, up to ${refundText(range.maxCents)}.`
              : `Up to ${refundText(range.maxCents)} of the room price of the nights not stayed.`}
          </p>
        )}
      </div>
    </Confirm>
  );
}

/**
 * Which rooms to cancel. A host cancellation always refunds the guest in
 * full, so each room shows what it cost; the total is capped at what is
 * left to refund (a goodwill refund may already have gone out).
 *
 * With `onContactSupport` it was opened by Refund booking: it says that this
 * cancels, and offers support for any other reason to refund.
 */
function CancelRooms({
  reservation,
  busy,
  perform,
  onContactSupport,
}: {
  reservation: HostReservation;
  busy: boolean;
  perform: Perform;
  onContactSupport?: () => void;
}) {
  const active = reservation.rooms.filter((r) => !r.cancelledAt);
  const [chosen, setChosen] = React.useState<string[]>(() => active.map((r) => r.reservationId));
  const picked = active.filter((r) => chosen.includes(r.reservationId));
  const refundCents = cancelRefundCents(reservation.refundLeft, picked);
  const everything = picked.length === active.length;
  const several = active.length > 1;

  const action =
    picked.length === 0
      ? "Pick a room"
      : everything
        ? `Cancel ${several ? "all rooms" : "booking"} and refund ${refundText(refundCents)}`
        : `Cancel ${picked.length} ${picked.length === 1 ? "room" : "rooms"} and refund ${refundText(refundCents)}`;

  return (
    <Confirm
      title={onContactSupport ? "A refund now cancels the booking" : several ? "Cancel rooms" : "Cancel this booking?"}
      body={
        several
          ? "Pick the rooms to cancel. The guest gets a full refund for each, from your Stripe balance. Our commission on it is returned to you."
          : "The guest gets a full refund from your Stripe balance. Our commission on it is returned to you."
      }
      action={action}
      destructive
      busy={busy}
      disabled={picked.length === 0}
      onConfirm={() =>
        perform(
          () => hostCancelRooms(reservation.id, everything ? null : picked.map((r) => r.reservationId)),
          "Cancelled and refunded",
        )
      }
    >
      <div className="flex flex-col gap-2">
        {several
          ? active.map((room) => {
              const id = `cancel-${room.reservationId}`;
              const checked = chosen.includes(room.reservationId);
              return (
                <label
                  key={room.reservationId}
                  htmlFor={id}
                  className="flex items-center gap-3 rounded-md border px-3 py-2.5 text-sm has-[[data-state=checked]]:border-input"
                >
                  <Checkbox
                    id={id}
                    checked={checked}
                    disabled={busy}
                    onCheckedChange={(value) =>
                      setChosen((current) =>
                        value === true
                          ? [...new Set([...current, room.reservationId])]
                          : current.filter((c) => c !== room.reservationId),
                      )
                    }
                  />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="font-medium">{room.roomName}</span>
                    <span className="text-xs text-muted-foreground">{room.tierLabel}</span>
                  </span>
                  <span className="tabular-nums">{refundText(room.paidCents)}</span>
                </label>
              );
            })
          : null}
        <div className="flex items-baseline justify-between rounded-md bg-muted px-3 py-2.5 text-sm font-semibold">
          <span>Guest gets back</span>
          <span className="tabular-nums">{refundText(refundCents)}</span>
        </div>
        {onContactSupport && (
          <ContactSupportLink
            variant="outline"
            category="bookings"
            linked={bookingLink(reservation.id)}
            onBeforeOpen={onContactSupport}
          >
            Another reason to refund? Contact support
          </ContactSupportLink>
        )}
      </div>
    </Confirm>
  );
}

/** Room price of the hotel's choosing; tourist tax all or nothing: its amount follows the town's rules, not the hotel. */
function Goodwill({ reservation, busy, perform }: { reservation: HostReservation; busy: boolean; perform: Perform }) {
  const left = reservation.refundLeft;
  const id = React.useId();
  const [roomPrice, setRoomPrice] = React.useState("");
  const [touristTax, setTouristTax] = React.useState(false);
  const typed = parseEuroInput(roomPrice);
  const tooMuch = typed.ok && typed.cents > left.roomPriceCents;
  const readable = roomPrice.trim() === "" || (typed.ok && !tooMuch);
  const cents = readable ? (typed.ok ? typed.cents : 0) + (touristTax ? left.touristTaxCents : 0) : 0;
  return (
    <Confirm
      title="Refund booking"
      body="From your Stripe balance. Commission comes back on the room price only."
      action={cents > 0 ? `Refund ${refundText(cents)}` : "Refund"}
      busy={busy}
      disabled={cents === 0}
      // The server reads the typed text into cents again: the browser is trusted for nothing.
      onConfirm={() => perform(() => hostGoodwillRefund(reservation.id, { roomPrice, touristTax }), "Refund sent")}
    >
      <div className="flex flex-col gap-4">
        {left.roomPriceCents > 0 && (
          <Field data-invalid={tooMuch || undefined}>
            <FieldLabel htmlFor={`${id}-room`}>Room price</FieldLabel>
            <Input
              id={`${id}-room`}
              inputMode="decimal"
              placeholder={`Up to ${refundText(left.roomPriceCents)}`}
              aria-invalid={tooMuch || undefined}
              aria-describedby={tooMuch ? `${id}-error` : undefined}
              value={roomPrice}
              onChange={(e) => setRoomPrice(e.target.value)}
            />
            {tooMuch && <FieldError id={`${id}-error`}>At most {refundText(left.roomPriceCents)}</FieldError>}
          </Field>
        )}
        {left.touristTaxCents > 0 && (
          <label
            htmlFor={`${id}-tax`}
            className="flex items-center gap-3 rounded-md border px-3 py-2.5 text-sm has-[[data-state=checked]]:border-input"
          >
            <Checkbox
              id={`${id}-tax`}
              checked={touristTax}
              disabled={busy}
              onCheckedChange={(value) => setTouristTax(value === true)}
            />
            <span className="flex-1 font-medium">Tourist tax</span>
            <span className="tabular-nums">{refundText(left.touristTaxCents)}</span>
          </label>
        )}
      </div>
    </Confirm>
  );
}
