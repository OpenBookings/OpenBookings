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

export type EmptyAction = { label: string; href: string };

export function ReservationsTable({
  reservations,
  emptyMessage,
  emptyAction,
  selectedId,
  onSelect,
  hrefFor,
}: {
  reservations: MockReservation[];
  emptyMessage: string;
  /** Where to go from an empty table, shown under the message. */
  emptyAction?: EmptyAction;
  selectedId?: string | null;
  onSelect?: (reservation: MockReservation) => void;
  /** Where a row leads, for a table that opens bookings on another page. */
  hrefFor?: (reservation: MockReservation) => string;
}) {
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
                <TableCell>{reservation.guestName}</TableCell>
                <TableCell>{reservation.roomName}</TableCell>
                <TableCell>
                  {dateFormatter.format(new Date(reservation.checkInDate))}
                </TableCell>
                <TableCell>
                  {dateFormatter.format(new Date(reservation.checkOutDate))}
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
