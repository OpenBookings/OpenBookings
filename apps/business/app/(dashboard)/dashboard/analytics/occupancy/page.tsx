import type { Metadata } from "next";
import { PAGES } from "@/lib/analytics/pages";
import { AnalyticsPage, type AnalyticsRouteProps } from "../_components/analytics-page";
import { OccupancyPageView } from "../_components/pages/occupancy-view";

export const metadata: Metadata = { title: `${PAGES.occupancy.title} · Analytics` };

export default function Page({ searchParams }: AnalyticsRouteProps) {
  return <AnalyticsPage page="occupancy" searchParams={searchParams} View={OccupancyPageView} />;
}
