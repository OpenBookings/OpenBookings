import type { Metadata } from "next";
import { PAGES } from "@/lib/analytics/pages";
import { AnalyticsPage, type AnalyticsRouteProps } from "../_components/analytics-page";
import { RevenuePageView } from "../_components/pages/revenue-view";

export const metadata: Metadata = { title: `${PAGES.revenue.title} · Analytics` };

export default function Page({ searchParams }: AnalyticsRouteProps) {
  return <AnalyticsPage page="revenue" searchParams={searchParams} View={RevenuePageView} />;
}
