"use server";

import { getServerSession } from "@/lib/auth";
import { pageAccess } from "@/lib/page-access";
import type { ReservationStatus } from "@/components/dashboard/reservation-types";
import { findReservationsByReference } from "./query";

/** What ⌘K shows for a booking: enough to recognise it, nothing more. */
export type BookingMatch = {
  id: string;
  reference: string;
  guestName: string;
  roomName: string;
  checkInDate: string;
  checkOutDate: string;
  status: ReservationStatus;
};

/**
 * ⌘K's lookup: bookings at the current hotel whose reference starts with
 * what was typed. References only, by design; names are searched on the
 * Reservations page. Empty for anyone who may not read reservations here.
 */
export async function findBookingsByReference(raw: string): Promise<BookingMatch[]> {
  if (typeof raw !== "string" || raw.length > 64) return [];
  const session = await getServerSession();
  if (!session) return [];
  const access = await pageAccess("reservations");
  if (access.level === "none") return [];
  const found = await findReservationsByReference(session, access.current?.propertyId ?? null, raw);
  return found.map((r) => ({
    id: r.id,
    reference: r.reference,
    guestName: r.guestName,
    roomName: r.roomName,
    checkInDate: r.checkInDate,
    checkOutDate: r.checkOutDate,
    status: r.status,
  }));
}
