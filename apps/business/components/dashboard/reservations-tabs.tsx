"use client";

import { CountBadge } from "@/components/ui/status-badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ReservationsTable } from "@/components/dashboard/reservations-table";
import type {
  ReservationSummary as MockReservation,
  ReservationBuckets,
} from "@/components/dashboard/reservation-types";

/** The booking open on the Reservations page. */
function reservationHref(reservation: MockReservation): string {
  return `/dashboard/bookings/reservations?id=${encodeURIComponent(reservation.id)}`;
}

export function ReservationsTabs({
  buckets,
  selectedId,
  onSelect,
}: {
  buckets: ReservationBuckets;
  selectedId?: string | null;
  onSelect?: (reservation: MockReservation) => void;
}) {
  const tabs = [
    {
      value: "upcoming",
      label: "Upcoming",
      reservations: buckets.upcoming,
      emptyMessage: "No upcoming reservations.",
      emptyAction: { label: "Check your availability", href: "/dashboard/listings/rates-availability" },
    },
    {
      value: "check-ins",
      label: "Check-ins",
      reservations: buckets.checkIns,
      emptyMessage: "No check-ins today.",
    },
    {
      value: "check-outs",
      label: "Check-outs",
      reservations: buckets.checkOuts,
      emptyMessage: "No check-outs today.",
    },
    {
      value: "in-house",
      label: "In-house",
      reservations: buckets.inHouse,
      emptyMessage: "Nobody in house right now.",
    },
  ];

  return (
    <Tabs defaultValue="upcoming" className="flex flex-col gap-4 px-4 lg:px-6">
      <TabsList>
        {tabs.map((tab) => (
          <TabsTrigger key={tab.value} value={tab.value}>
            {tab.label}
            <CountBadge>{tab.reservations.length}</CountBadge>
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((tab) => (
        <TabsContent key={tab.value} value={tab.value}>
          <ReservationsTable
            reservations={tab.reservations}
            emptyMessage={tab.emptyMessage}
            emptyAction={"emptyAction" in tab ? tab.emptyAction : undefined}
            selectedId={selectedId}
            onSelect={onSelect}
            hrefFor={onSelect ? undefined : reservationHref}
          />
        </TabsContent>
      ))}
    </Tabs>
  );
}
