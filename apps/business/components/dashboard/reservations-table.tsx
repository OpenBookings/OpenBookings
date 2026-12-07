"use client";

import { formatCents } from "@openbookings/pricing/money";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ReservationStatusBadge } from "@/components/dashboard/reservation-status";
import type { ReservationSummary as MockReservation } from "@/components/dashboard/reservation-types";

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
});
const dateWithYearFormatter = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** "7 Dec", or "2 Jun 2025" for a day outside this year (search reaches back years). */
function formatStayDate(iso: string): string {
  const date = new Date(iso);
  return date.getFullYear() === new Date().getFullYear()
    ? dateFormatter.format(date)
    : dateWithYearFormatter.format(date);
}

/** The guest's name with each searched word marked, so a host sees why a row matched. */
function Highlighted({ text, words }: { text: string; words: string[] }) {
  if (words.length === 0) return <>{text}</>;
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = text.split(new RegExp(`(${escaped.join("|")})`, "gi"));
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded-xs bg-accent-foreground/15 px-px text-inherit">
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

export type EmptyAction = { label: string; href: string };

export function ReservationsTable({
  reservations,
  emptyMessage,
  emptyAction,
  selectedId,
  onSelect,
  hrefFor,
  highlight,
}: {
  reservations: MockReservation[];
  emptyMessage: string;
  /** Where to go from an empty table, shown under the message. */
  emptyAction?: EmptyAction;
  selectedId?: string | null;
  onSelect?: (reservation: MockReservation) => void;
  /** Where a row leads, for a table that opens bookings on another page. */
  hrefFor?: (reservation: MockReservation) => string;
  /** A name search: its words are marked in the guest column. */
  highlight?: string;
}) {
  const words = (highlight ?? "").trim().split(/\s+/).filter((w) => w.length > 0);
  const router = useRouter();
  const open = (reservation: MockReservation) => {
    if (onSelect) onSelect(reservation);
    else if (hrefFor) router.push(hrefFor(reservation));
  };
  const clickable = Boolean(onSelect || hrefFor);

  return (
    <div className="overflow-hidden rounded-xl border">
      <Table>
        <TableHeader className="bg-muted">
          <TableRow>
            <TableHead>Reservation</TableHead>
            <TableHead>Guest</TableHead>
            <TableHead>Room</TableHead>
            <TableHead>Check-in</TableHead>
            <TableHead>Check-out</TableHead>
            <TableHead className="text-right">Guests</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {reservations.length === 0 ? (
            <TableRow>
              <TableCell colSpan={8} className="h-28 text-center text-muted-foreground">
                <div className="flex flex-col items-center gap-2.5">
                  {emptyMessage}
                  {emptyAction ? (
                    <Button asChild variant="outline" size="sm">
                      <Link href={emptyAction.href}>{emptyAction.label}</Link>
                    </Button>
                  ) : null}
                </div>
              </TableCell>
            </TableRow>
          ) : (
            reservations.map((reservation) => (
              <TableRow
                key={reservation.id}
                data-state={
                  selectedId === reservation.id ? "selected" : undefined
                }
                className={clickable ? "cursor-pointer" : undefined}
                onClick={clickable ? () => open(reservation) : undefined}
              >
                <TableCell className="font-medium">
                  {hrefFor && !onSelect ? (
                    // The link is the row's keyboard and middle-click way in;
                    // a plain click on the row goes to the same place.
                    <Link
                      href={hrefFor(reservation)}
                      onClick={(event) => event.stopPropagation()}
                      className="underline-offset-4 hover:underline focus-visible:underline"
                    >
                      {reservation.reference}
                    </Link>
                  ) : (
                    reservation.reference
                  )}
                </TableCell>
                <TableCell>
                  <Highlighted text={reservation.guestName} words={words} />
                </TableCell>
                <TableCell>{reservation.roomName}</TableCell>
                <TableCell>
                  {formatStayDate(reservation.checkInDate)}
                </TableCell>
                <TableCell>
                  {formatStayDate(reservation.checkOutDate)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {reservation.guests}
                  {reservation.extrasLabel ? (
                    <span className="text-muted-foreground block text-xs">{reservation.extrasLabel}</span>
                  ) : null}
                </TableCell>
                <TableCell>
                  <ReservationStatusBadge status={reservation.status} />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatCents(reservation.totalCents)}
                  {reservation.atHotelCents ? (
                    <span className="text-muted-foreground block text-xs">
                      + {formatCents(reservation.atHotelCents)} at the hotel
                    </span>
                  ) : null}
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
