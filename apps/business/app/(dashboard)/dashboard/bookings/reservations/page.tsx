import type { Metadata } from "next";
import { PageHold } from "@/components/dashboard/page-loaders";
import { PageHeader } from "@/components/dashboard/page-header";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ReservationsView } from "@/components/dashboard/reservations-view";
import { getServerSession } from "@/lib/auth";
import { NoAccessPage } from "@/components/dashboard/no-access-page";
import { pageAccess } from "@/lib/page-access";
import { managedBy } from "@/lib/apps/managed";
import {
  loadHostReservation,
  loadUpcomingReservations,
  MIN_SEARCH_LENGTH,
  RESERVATIONS_MAX_SHOWN,
  RESERVATIONS_PAGE_SIZE,
  searchHostReservations,
} from "@/lib/reservations/query";

export const metadata: Metadata = { title: "Reservations" };

interface PageProps {
  searchParams: Promise<{ q?: string | string[]; show?: string | string[]; id?: string | string[] }>;
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

/**
 * How many rows to show: 12, then 12 more for each "Show more". Query params
 * are user input, so anything else becomes the nearest step in range.
 */
function shownFrom(raw: string): number {
  const asked = Number(raw);
  if (!Number.isFinite(asked) || asked <= RESERVATIONS_PAGE_SIZE) return RESERVATIONS_PAGE_SIZE;
  const steps = Math.ceil(asked / RESERVATIONS_PAGE_SIZE) * RESERVATIONS_PAGE_SIZE;
  return Math.min(steps, RESERVATIONS_MAX_SHOWN);
}

export default async function ReservationsPage({ searchParams }: PageProps) {
  const session = await getServerSession();
  if (!session) redirect("/login");
  const access = await pageAccess("reservations");
  if (access.level === "none") {
    return (
      <PageHold id="reservations" fill>
        <NoAccessPage navKey="reservations" current={access.current} />
      </PageHold>
    );
  }
  const propertyId = access.current?.propertyId ?? null;
  const params = await searchParams;
  const search = first(params.q).trim().slice(0, 100);
  const shown = shownFrom(first(params.show));
  const selectedId = first(params.id);

  // No search: the bookings that aren't over yet. A search reaches every stay, past and future.
  const searching = search.length >= MIN_SEARCH_LENGTH;
  const [{ reservations, total }, managed] = await Promise.all([
    searching
      ? searchHostReservations(session, propertyId, search, shown)
      : loadUpcomingReservations(session, propertyId, shown),
    propertyId ? managedBy(propertyId) : null,
  ]);

  // A booking opened by link or from ⌘K may not be on the list in view (an
  // older stay, say). Load it on its own so the panel still opens.
  const selected =
    selectedId && !reservations.some((r) => r.id === selectedId)
      ? await loadHostReservation(session, propertyId, selectedId)
      : null;

  return (
    <PageHold id="reservations" fill>
      <PageHeader
        title="Reservations"
        description="See who's coming next, or find any booking, past or future."
        className="shrink-0 px-4 pb-4 md:pb-6 lg:px-6"
      />
      <Suspense>
        <ReservationsView
          reservations={reservations}
          total={total}
          search={searching ? search : ""}
          shown={shown}
          maxShown={RESERVATIONS_MAX_SHOWN}
          selected={selected}
          managed={managed !== null}
        />
      </Suspense>
    </PageHold>
  );
}
