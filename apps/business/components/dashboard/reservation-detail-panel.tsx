"use client";

import { BRAND_NAME } from "@openbookings/site-config";
import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { formatCents } from "@openbookings/pricing/money";
import { AttentionAlert } from "@/components/dashboard/attention-alert";
import { InlineLoader } from "@/components/dashboard/inline-loader";
import { AlertDescription, AlertTitle } from "@/components/ui/alert";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  deliveryBadge,
  notDeliveredAlert,
  type BookingDelivery,
  type DeliveryBadge,
  type DeliveryFailure,
} from "@/lib/apps/managed-view";
import { SectionLabel } from "@/components/dashboard/page-header";
import { BookingTimeline } from "@/components/dashboard/booking-timeline";
import { GuestContactSeal } from "@/components/dashboard/break-the-glass";
import type { HostReservation } from "@/lib/reservations/shape";

const fullDateFormatter = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const ticketDate = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** "€1,234.50": receipts always show the cents. */
const money = (cents: number) => formatCents(cents, { whole: "always-decimals" });

const utcDate = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);
const DAY = 86_400_000;

function nightCount(reservation: HostReservation): number {
  const nights = (utcDate(reservation.checkOutDate).getTime() - utcDate(reservation.checkInDate).getTime()) / DAY;
  return Math.max(1, Math.round(nights));
}

/** Today's date at the property, as YYYY-MM-DD. */
function propertyToday(timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/** A short line above the dates: how far off the stay is, at the property. */
function stayCountdown(reservation: HostReservation): string | null {
  if (reservation.status === "cancelled" || reservation.status === "no_show") return null;
  const today = utcDate(propertyToday(reservation.timezone)).getTime();
  const checkIn = utcDate(reservation.checkInDate).getTime();
  const checkOut = utcDate(reservation.checkOutDate).getTime();
  if (today > checkOut) return null;
  if (today === checkOut) return "Leaving today";
  if (today >= checkIn) return "Staying now";
  const days = Math.round((checkIn - today) / DAY);
  if (days === 0) return "Arriving today";
  if (days === 1) return "Arriving tomorrow";
  return `Arriving in ${days} days`;
}

function DetailField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <span className="text-muted-foreground text-sm">{label}</span>
      <span className="text-right text-sm font-medium">{value}</span>
    </div>
  );
}

function DetailSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col">
      <SectionLabel as="h3" className="mb-4 border-b pb-2 text-foreground">{title}</SectionLabel>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  );
}

/**
 * Check-in ↔ check-out as a ticket, adapted from the guest's booking page
 * (apps/web/app/bookings/[booking-ref]): the dates lead, the nights sit
 * between them.
 */
function StayTicket({ reservation }: { reservation: HostReservation }) {
  const nights = nightCount(reservation);
  const countdown = stayCountdown(reservation);
  const nightsLabel = `${nights} ${nights === 1 ? "night" : "nights"}`;
  return (
    <section aria-label="Stay" className="rounded-lg border bg-muted">
      {countdown ? (
        <SectionLabel className="px-4 pt-3.5">{countdown}</SectionLabel>
      ) : null}
      <div className={`grid grid-cols-[1fr_auto_1fr] items-start gap-3 px-4 pb-4 ${countdown ? "pt-2" : "pt-4"}`}>
        <div>
          <p className="text-muted-foreground text-xs">Check-in</p>
          <p className="mt-0.5 text-lg font-semibold leading-tight">{ticketDate.format(utcDate(reservation.checkInDate))}</p>
          {reservation.checkInTime ? (
            <p className="text-muted-foreground mt-0.5 text-xs">from {reservation.checkInTime}</p>
          ) : null}
        </div>
        <div className="flex h-full items-center">
          <span className="text-muted-foreground rounded-full border px-2.5 py-0.5 text-xs whitespace-nowrap">
            {nightsLabel}
          </span>
        </div>
        <div className="text-right">
          <p className="text-muted-foreground text-xs">Check-out</p>
          <p className="mt-0.5 text-lg font-semibold leading-tight">{ticketDate.format(utcDate(reservation.checkOutDate))}</p>
          {reservation.checkOutTime ? (
            <p className="text-muted-foreground mt-0.5 text-xs">until {reservation.checkOutTime}</p>
          ) : null}
        </div>
      </div>
      {reservation.departedEarlyOn ? (
        <p className="text-muted-foreground border-t px-4 py-2.5 text-xs">
          Left early after the night of {fullDateFormatter.format(utcDate(reservation.departedEarlyOn))}
        </p>
      ) : null}
    </section>
  );
}

/**
 * The rooms with their rate and price, then what was paid: quiet, it's the
 * detail. When each rate's free cancellation ends is in the timeline above.
 */
function RoomsAndPayment({ reservation }: { reservation: HostReservation }) {
  const count = reservation.rooms.length;
  // Refunds OpenBookings made; money that left outside it has lines of its own.
  const outside = reservation.outsideRefunds.reduce((sum, r) => sum + r.amountCents, 0);
  const ownRefundedCents = Math.max(0, reservation.refundedCents - outside);
  return (
    <section aria-labelledby="panel-rooms">
      <h3 id="panel-rooms" className="text-muted-foreground text-xs">
        {count === 1 ? "Room" : `${count} rooms`}
      </h3>
      <ul className="mt-2 divide-y border-y">
        {reservation.rooms.map((room) => (
          <li key={room.reservationId} className="py-3">
            <div className="flex items-baseline justify-between gap-4">
              <div className="min-w-0">
                <p className={room.cancelledAt ? "text-muted-foreground text-sm line-through" : "text-sm font-medium"}>
                  {room.roomName}
                </p>
                <p className="text-muted-foreground text-xs">
                  {room.cancelledAt ? `Cancelled ${shortDate.format(utcDate(room.cancelledAt))}` : `${room.tierLabel} rate`}
                </p>
              </div>
              <span className="text-muted-foreground text-sm tabular-nums">{money(room.paidCents)}</span>
            </div>
          </li>
        ))}
      </ul>
      <dl className="mt-3 flex flex-col gap-1 text-sm">
        <div className="flex justify-between gap-4">
          <dt className="text-muted-foreground">Paid</dt>
          <dd className="font-medium tabular-nums">{money(reservation.totalCents)}</dd>
        </div>
        {ownRefundedCents > 0 ? (
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Refunded</dt>
            <dd className="tabular-nums">− {money(ownRefundedCents)}</dd>
          </div>
        ) : null}
        {reservation.outsideRefunds.map((r, index) => (
          <div key={`${r.at}-${index}`} className="flex flex-col">
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">
                {r.kind === "dispute" ? "Lost dispute" : `Refunded outside ${BRAND_NAME}`} ·{" "}
                {shortDate.format(new Date(r.at))}
              </dt>
              <dd className="tabular-nums">− {money(r.amountCents)}</dd>
            </div>
            <p className="text-muted-foreground text-xs">
              {r.split
                ? `Room price ${money(r.split.roomPriceCents)} · tourist tax ${money(r.split.touristTaxCents)}`
                : `Not explained yet: ${BRAND_NAME} support will ask you what it was for.`}
            </p>
          </div>
        ))}
        {reservation.atHotelCents > 0 ? (
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">To collect at check-in</dt>
            <dd className="tabular-nums">{money(reservation.atHotelCents)}</dd>
          </div>
        ) : null}
      </dl>
      {reservation.extrasLabel ? (
        <p className="text-muted-foreground mt-2 text-xs">
          {reservation.atHotelCents > 0
            ? "Cots and extra beds are paid at your property, not online. This amount is not in your payout."
            : "Cots and extra beds booked here are free."}
        </p>
      ) : null}
      {reservation.refundIssue ? (
        <p className="text-destructive mt-2 text-xs">A refund hasn&apos;t gone through yet. Retry it from the actions below.</p>
      ) : null}
    </section>
  );
}

/** The one booking state the hotel must act on, at the top of the panel. */
function NotDeliveredAlert({ failure }: { failure?: DeliveryFailure }) {
  const copy = notDeliveredAlert(failure);
  return (
    <AttentionAlert>
      <TriangleAlert aria-hidden />
      <AlertTitle>{copy.title}</AlertTitle>
      <AlertDescription>
        <p>
          {copy.description}{" "}
          <Link
            href="/dashboard/listings/channel-manager"
            className="text-foreground underline underline-offset-2 hover:no-underline"
          >
            Channel manager
          </Link>
        </p>
      </AlertDescription>
    </AttentionAlert>
  );
}

/** Whether the booking reached SiteMinder: one badge and a line, at the end of the panel. */
function SiteMinderSection({ loading, badge }: { loading: boolean; badge: DeliveryBadge | null }) {
  if (!loading && !badge) return null;
  return (
    <DetailSection title="SiteMinder">
      {loading ? (
        <InlineLoader label="Checking SiteMinder" size="sm" className="justify-start" />
      ) : badge ? (
        <>
          <div className="flex items-center justify-between gap-4">
            <span className="text-muted-foreground text-sm">Delivery</span>
            <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
          </div>
          <p className="text-muted-foreground text-xs">{badge.detail}</p>
        </>
      ) : null}
    </DetailSection>
  );
}

export function ReservationDetailBody({
  reservation,
  seal,
  siteMinder = null,
}: {
  reservation: HostReservation;
  /** The guest's phone and address: sealed until someone opens them. */
  seal: React.ComponentProps<typeof GuestContactSeal>;
  /** On a hotel connected to SiteMinder: whether this booking arrived there. Null otherwise. */
  siteMinder?: { loading: boolean; delivery: BookingDelivery | null } | null;
}) {
  const badge = siteMinder ? deliveryBadge(siteMinder.delivery, reservation.timezone) : null;
  return (
    <div className="flex flex-col gap-7">
      {badge?.notDelivered ? <NotDeliveredAlert failure={siteMinder?.delivery?.failure} /> : null}
      <DetailSection title="Guest">
        <DetailField label="Name" value={reservation.guestName} />
        <DetailField label="Party" value={reservation.partyLabel} />
        {reservation.extrasLabel ? <DetailField label="Cots & extra beds" value={reservation.extrasLabel} /> : null}
        <GuestContactSeal {...seal} />
      </DetailSection>
      <StayTicket reservation={reservation} />
      <BookingTimeline timeline={reservation.timeline} />
      <RoomsAndPayment reservation={reservation} />
      {siteMinder ? <SiteMinderSection loading={siteMinder.loading} badge={badge} /> : null}
    </div>
  );
}
