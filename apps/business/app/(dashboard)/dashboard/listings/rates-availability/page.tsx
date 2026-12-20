import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BedDoubleIcon, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { getServerSession } from "@/lib/auth";
import { isIsoDate } from "@/lib/iso-date";
import { pageAccess } from "@/lib/page-access";
import { NoAccessPage } from "@/components/dashboard/no-access-page";
import { EditAccessProvider } from "@/components/dashboard/edit-access";
import {
  propertyHasOrganisation,
  propertyRatesConfirmed,
  userCanConfirmRates,
} from "@openbookings/authz";
import { PageHold, PageLoading } from "@/components/dashboard/page-loaders";
import { loadManagedRooms } from "@/lib/apps/managed";
import { MANAGED_REASON } from "@/lib/apps/managed-view";
import { AriView } from "./_components/ari-view";
import { addDays, loadAriGrid, propertyToday, toIsoDate } from "./_lib/ari-query";
import { buildMockAriGrid } from "./_lib/mock-ari";
import { STAY_LENGTHS } from "./_lib/types";

export const metadata: Metadata = { title: "Rates & Availability" };

const DEFAULT_WINDOW_DAYS = 14;
const ALLOWED_WINDOWS = [7, 14, 30];

interface PageProps {
  searchParams: Promise<{
    start?: string;
    days?: string;
    stay?: string;
    demo?: string;
  }>;
}

/** Query params are user input — clamp them rather than trusting the URL. */
function parseParams(params: Awaited<PageProps["searchParams"]>) {
  // A real day only: "2026-02-30" passes a pattern check and then crashes the query.
  // Missing or invalid: undefined, so the caller can default to the hotel's today.
  const start = isIsoDate(params.start) ? params.start : undefined;

  const requestedDays = Number(params.days);
  const windowDays = ALLOWED_WINDOWS.includes(requestedDays)
    ? requestedDays
    : DEFAULT_WINDOW_DAYS;

  const requestedStay = Number(params.stay);
  const stayLength = (STAY_LENGTHS as readonly number[]).includes(requestedStay)
    ? requestedStay
    : 1;

  return { start, windowDays, stayLength };
}

export default async function RatesAvailabilityPage({
  searchParams,
}: PageProps) {
  return (
    // No header bar of its own: the listings layout already puts the section name
    // and search in a bar above this, and a second one only steals grid height.
    //
    // The negative bottom margin cancels that layout's bottom padding, which
    // every other listings tab wants and this one cannot have: the legend is
    // pinned to the floor of the grid, and 24px of dead space under it reads
    // as the legend having come loose.
    <div className="-mb-4 flex min-h-0 flex-1 flex-col md:-mb-6">
      <Suspense fallback={<PageLoading id="rates" />}>
        <PageHold id="rates" fill>
          <AriContent searchParams={searchParams} />
        </PageHold>
      </Suspense>
    </div>
  );
}

async function AriContent({ searchParams }: PageProps) {
  const session = await getServerSession();
  if (!session) redirect("/login");

  const access = await pageAccess("rates");
  if (access.level === "none") return <NoAccessPage navKey="rates" current={access.current} />;

  const params = await searchParams;
  const { start: requestedStart, windowDays, stayLength } = parseParams(params);

  // Opt-in, never a fallback: a property with real-but-thin data should look
  // thin. Quietly substituting invented numbers on an inventory screen is how
  // a host closes rooms they did not mean to close.
  if (params.demo === "1") {
    const start = requestedStart ?? toIsoDate(new Date());
    const demo = buildMockAriGrid(start, windowDays, stayLength);
    return (
      <>
        <DemoBanner />
        <AriView
          key="demo"
          data={demo}
          startDate={start}
          windowDays={windowDays}
          rates={{ confirmed: true, canConfirm: false, hasOrganisation: true }}
        />
      </>
    );
  }

  // The current hotel, never one named in the URL.
  const { current } = access;
  if (!current) return <EmptyState />;
  const propertyId = current.propertyId;
  // The hotel's own today, not the server's UTC date.
  const start = requestedStart ?? (await propertyToday(session, propertyId)) ?? toIsoDate(new Date());

  const data = await loadAriGrid(
    session,
    propertyId,
    { start, end: addDays(start, windowDays - 1) },
    { stayLength },
  );

  if (!data) return <EmptyState />;

  const [ratesConfirmed, canConfirmRates, hasOrganisation, managed] = await Promise.all([
    propertyRatesConfirmed(propertyId),
    userCanConfirmRates(session, propertyId),
    propertyHasOrganisation(propertyId),
    loadManagedRooms(propertyId),
  ]);

  // Keyed on the property alone: moving through weeks, ranges or stay lengths
  // must not remount the shell, or the host's filters and expanded rows are
  // thrown away on every chevron press. Switching property is a different
  // dataset, so there a fresh shell is right.
  //
  // While SiteMinder runs this hotel's rates the grid is read-only for
  // everyone, with SiteMinder as the reason (the server refuses the writes).
  return (
    <EditAccessProvider
      canEdit={access.level === "edit" && !managed}
      hotelName={current.propertyName}
      reason={managed ? MANAGED_REASON : null}
    >
      <AriView
        key={propertyId}
        data={data}
        startDate={start}
        windowDays={windowDays}
        rates={{ confirmed: ratesConfirmed, canConfirm: canConfirmRates, hasOrganisation }}
        managed={managed}
        // Rate plans are structure: made here even while SiteMinder sets their prices (R19).
        canAddRatePlan={access.level === "edit"}
      />
    </EditAccessProvider>
  );
}

/**
 * Unmissable, because every edit control on the screen below is live UI over
 * data that does not exist. Nothing here writes to the database.
 */
function DemoBanner() {
  return (
    <div className="flex items-center gap-2 border-(--amber-11)/30 border-b bg-(--amber-3) px-4 py-2 text-(--amber-11) text-sm lg:px-6">
      <TriangleAlert className="size-4 shrink-0" aria-hidden />
      <span>
        Demo data — nothing here is real and edits will not save.{" "}
        <Link href="/dashboard/listings/rates-availability" className="underline">
          Switch to your live rates
        </Link>
        .
      </span>
    </div>
  );
}

function EmptyState() {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <BedDoubleIcon />
        </EmptyMedia>
        <EmptyTitle>No room types yet</EmptyTitle>
        <EmptyDescription>Add a room type with a rate, and its calendar shows up here.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button asChild size="sm">
          <Link href="/dashboard/listings/rooms">Add a room type</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
