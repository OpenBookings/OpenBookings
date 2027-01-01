import { allowedActions, checkInClosesAt, hostNoShowDeadline, knowsPolicyVersion, refundCancelsBooking, type BookingAction, type BookingStatus } from "@openbookings/pricing";
import type { HostBooking } from "./queries";

/**
 * The buttons on the Reservations page, by the names the host sees
 * (apps/business/components/dashboard/host-booking-actions.tsx), and what each
 * does. The bot doesn't import the business app, so actions.test.ts checks the
 * names stay equal.
 */
export const HOST_BUTTONS: Record<BookingAction | "retry_refund", { button: string; does: string }> = {
  mark_checked_in: { button: "Check in", does: "Marks the guest as arrived." },
  mark_no_show: { button: "Mark as no-show", does: "Records that the guest never came, and refunds what the no_show line says." },
  record_early_departure: { button: "Guest left early", does: "Records an early departure, during the stay or after it, once. The host picks the last night stayed and how much of the room price to refund; the tourist tax for the nights not stayed is worked out, as the leaving_early and tourist_tax lines say." },
  cancel: { button: "Cancel booking", does: "Cancels the booking for the hotel. The guest gets a full refund, whatever the cancellation rules say." },
  goodwill_refund: { button: "Refund booking", does: "Refunds the room price the host fills in there, and all tourist tax that is left if they tick it, for any reason and whatever the cancellation rules say. For a guest who left early, Guest left early works out the right tourist tax. Commission comes back on the room price only." },
  retry_refund: { button: "Retry refund", does: "Sends a refund that didn't go through again." },
};

/** Refund booking before check-in time. */
export const REFUND_THAT_CANCELS = {
  button: HOST_BUTTONS.goodwill_refund.button,
  does: "Until check-in time, a refund cancels the booking for the hotel, and the guest gets a full refund. To refund for another reason and keep the booking, the host contacts support.",
};

/** What a host can still do with this booking, by the rules the Reservations page uses. */
export function hostActions(b: HostBooking, now: Date): BookingAction[] {
  // Without its policy snapshot (still pending) a booking has no actions.
  if (b.rooms.length === 0 || b.rooms.some((r) => !r.check_in_at)) return [];
  if (b.rooms.some((r) => r.policy_version !== undefined && !knowsPolicyVersion(r.policy_version))) return [];
  return allowedActions({
    status: b.status as BookingStatus,
    checkInAt: new Date(b.rooms[0]!.check_in_at!),
    checkInClosesAt: checkInClosesAt({
      arrivalDate: b.check_in_date,
      checkInTime: b.check_in_time,
      checkInUntil: b.check_in_until,
      timeZone: b.timezone,
    }),
    checkOutDate: b.check_out_date,
    timeZone: b.timezone,
    now,
    noShowUntil: hostNoShowDeadline({
      checkOutDate: b.check_out_date,
      checkOutTime: b.check_out_time,
      timeZone: b.timezone,
    }),
  }).filter((a) => !(a === "record_early_departure" && b.departed_early_on));
}

/** The buttons for them. The viewer's role may allow less; the prompt says so. */
export function hostButtons(b: HostBooking, now: Date): { button: string; does: string }[] {
  const actions: (BookingAction | "retry_refund")[] = hostActions(b, now).filter((a) => !(a === "goodwill_refund" && b.refunded_cents >= b.total_cents),
  );
  if (b.unsettled_refunds > 0) actions.push("retry_refund");
  const cancels = () => refundCancelsBooking({ status: b.status as BookingStatus, checkInAt: new Date(b.rooms[0]!.check_in_at!), now });
  return actions.map((a) => (a === "goodwill_refund" && cancels() ? REFUND_THAT_CANCELS : HOST_BUTTONS[a]));
}
