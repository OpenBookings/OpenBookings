"use client";

import { RouteError } from "@/components/route-error";

/** Below the dashboard layout, so the sidebar stays when a page throws. */
export default function DashboardError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError error={error} retry={retry} />;
}
