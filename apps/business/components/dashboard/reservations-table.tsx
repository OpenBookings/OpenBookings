"use client";

import { formatCents } from "@openbookings/pricing/money";
import Link from "next/link";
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
}: {
  reservations: MockReservation[];
  emptyMessage: string;
  /** Where to go from an empty table, shown under the message. */
  emptyAction?: EmptyAction;
  selectedId?: string | null;
  onSelect?: (reservation: MockReservation) => void;
}) {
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
                className={onSelect ? "cursor-pointer" : undefined}
                onClick={onSelect ? () => onSelect(reservation) : undefined}
              >
                <TableCell className="font-medium">{reservation.reference}</TableCell>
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
