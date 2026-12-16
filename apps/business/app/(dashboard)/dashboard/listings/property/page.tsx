import type { Metadata } from "next";
import { Suspense } from "react";
import { NoListing } from "@/components/dashboard/no-listing";
import { redirect } from "next/navigation";
import { query } from "@openbookings/db";
import { propertyReadiness, readinessCopy, readinessEnforced } from "@openbookings/billing/readiness";
import { getServerSession } from "@/lib/auth";
import { pageAccess } from "@/lib/page-access";
import { NoAccessPage } from "@/components/dashboard/no-access-page";
import { EditAccessProvider } from "@/components/dashboard/edit-access";
import { PageHold, PageLoading } from "@/components/dashboard/page-loaders";
import { PropertyEditor } from "./_components/property-editor";
import { loadAmenityCatalog, loadEditorData } from "./_lib/query";
import { sectionFromParam } from "./_lib/section-param";
import type { SectionId } from "./_lib/types";

export const metadata: Metadata = { title: "Property" };

export default async function PropertyPage({
  searchParams,
}: {
  /** `?section=photos` opens that section (links from the Overview checklist). */
  searchParams: Promise<{ section?: string | string[] }>;
}) {
  const section = sectionFromParam((await searchParams).section);
  return (
    // No header of its own: the listings layout already renders the section
    // name above this, and a second one only steals pane height.
    <div className="flex min-h-0 flex-1 flex-col">
      <Suspense fallback={<PageLoading id="property" />}>
        <EditorContent section={section} />
      </Suspense>
    </div>
  );
}

async function EditorContent({ section }: { section: SectionId }) {
  const session = await getServerSession();
  if (!session) redirect("/login");

  const access = await pageAccess("property");
  if (access.level === "none") {
    return (
      <PageHold id="property" fill>
        <NoAccessPage navKey="property" current={access.current} />
      </PageHold>
    );
  }
  const { current } = access;
  const [data, amenities] = await Promise.all([
    loadEditorData(session, current?.propertyId ?? null),
    loadAmenityCatalog(),
  ]);

  if (!data) return <NoProperty />;

  // Stripe's own "can this account charge" is left out: the page should not
  // wait on a network call. Publishing makes it.
  const readiness = readinessEnforced()
    ? (
        await propertyReadiness(
          { query: async (text, values) => ({ rows: await query(text, values) }) },
          data.property.id,
        )
      ).missing.map((item) => ({ item, label: readinessCopy(item) }))
    : [];

  return (
    <PageHold id="property" fill>
      <EditAccessProvider canEdit={access.level === "edit"} hotelName={current?.propertyName}>
        <PropertyEditor data={data} amenities={amenities} readiness={readiness} initialSection={section} />
      </EditAccessProvider>
    </PageHold>
  );
}

/**
 * Reachable when a host's onboarding predates the promotion in promotion.ts and
 * the backfill has not run for them. Points at support rather than offering a
 * create form: a property created here would bypass the legal and Stripe steps
 * onboarding exists to collect.
 */
function NoProperty() {
  return <NoListing />;
}
