import type { Metadata } from "next";
import { Suspense } from "react";
import { NoListing } from "@/components/dashboard/no-listing";
import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth";
import { pageAccess } from "@/lib/page-access";
import { NoAccessPage } from "@/components/dashboard/no-access-page";
import { EditAccessProvider } from "@/components/dashboard/edit-access";
import { PageHold, PageLoading } from "@/components/dashboard/page-loaders";
import { loadManagedRooms } from "@/lib/apps/managed";
import { RoomsIndex } from "./_components/rooms-index";
import { loadRoomsIndex } from "./_lib/query";

export const metadata: Metadata = { title: "Rooms" };

export default function RoomsPage() {
  return (
    // No header bar of its own, like the Property page: the listings
    // layout already names the section.
    <div className="flex min-h-0 flex-1 flex-col">
      <Suspense fallback={<PageLoading id="rooms" />}>
        <IndexContent />
      </Suspense>
    </div>
  );
}

async function IndexContent() {
  const session = await getServerSession();
  if (!session) redirect("/login");

  const access = await pageAccess("rooms");
  if (access.level === "none") {
    return (
      <PageHold id="rooms" fill>
        <NoAccessPage navKey="rooms" current={access.current} />
      </PageHold>
    );
  }
  const { current } = access;
  const data = await loadRoomsIndex(session, current?.propertyId ?? null);
  if (!data) return <NoProperty />;
  const managed = current ? await loadManagedRooms(current.propertyId) : null;

  return (
    <PageHold id="rooms" fill>
      <EditAccessProvider canEdit={access.level === "edit"} hotelName={current?.propertyName}>
        <RoomsIndex data={data} managed={managed} />
      </EditAccessProvider>
    </PageHold>
  );
}

/** Same dead end as the Property page: rooms hang off a property onboarding creates. */
function NoProperty() {
  return <NoListing />;
}
