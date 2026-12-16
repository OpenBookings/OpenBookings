import type { Metadata } from "next";
import { PageHeader } from "@/components/dashboard/page-header";
import { SiteHeader } from "@/components/dashboard/site-header";
import { ComingSoon } from "@/components/dashboard/coming-soon";

export const metadata: Metadata = { title: "Profile" };

export default function ProfilePage() {
  return (
    <>
      <SiteHeader title="Profile" />
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="@container/main flex min-h-0 flex-1 flex-col gap-2">
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto py-4 md:gap-6 md:py-6">
            <PageHeader
              title="Profile"
              description="Change the name and email you sign in with."
              className="px-4 lg:px-6"
            />
            <ComingSoon title="Profile" />
          </div>
        </div>
      </div>
    </>
  );
}
