import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BedDoubleIcon, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { getServerSession } from "@/lib/auth";
import { pageAccess } from "@/lib/page-access";
import { NoAccessPage } from "@/components/dashboard/no-access-page";
import { EditAccessProvider } from "@/components/dashboard/edit-access";
import {
  propertyHasOrganisation,
  propertyRatesConfirmed,
  userCanConfirmRates,
} from "@openbookings/authz";
import { PageHold, PageLoading } from "@/components/dashboard/page-loaders";
import { AriView } from "./_components/ari-view";
import { addDays, loadAriGrid, toIsoDate } from "./_lib/ari-query";
import { buildMockAriGrid } from "./_lib/mock-ari";
import { STAY_LENGTHS } from "./_lib/types";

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
  const start = /^\d{4}-\d{2}-\d{2}$/.test(params.start ?? "")
    ? params.start!
    : toIsoDate(new Date());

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
  const { start, windowDays, stayLength } = parseParams(params);

  // Opt-in, never a fallback: a property with real-but-thin data should look
  // thin. Quietly substituting invented numbers on an inventory screen is how
  // a host closes rooms they did not mean to close.
  if (params.demo === "1") {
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

  const data = await loadAriGrid(
    session,
    propertyId,
    { start, end: addDays(start, windowDays - 1) },
    { stayLength },
  );

  if (!data) return <EmptyState />;

  const [ratesConfirmed, canConfirmRates, hasOrganisation] = await Promise.all([
    propertyRatesConfirmed(propertyId),
    userCanConfirmRates(session, propertyId),
    propertyHasOrganisation(propertyId),
  ]);

  // Keyed on the property alone: moving through weeks, ranges or stay lengths
  // must not remount the shell, or the host's filters and expanded rows are
  // thrown away on every chevron press. Switching property is a different
  // dataset, so there a fresh shell is right.
  return (
    <EditAccessProvider canEdit={access.level === "edit"} hotelName={current.propertyName}>
      <AriView
        key={propertyId}
        data={data}
        startDate={start}
        windowDays={windowDays}
        rates={{ confirmed: ratesConfirmed, canConfirm: canConfirmRates, hasOrganisation }}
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
