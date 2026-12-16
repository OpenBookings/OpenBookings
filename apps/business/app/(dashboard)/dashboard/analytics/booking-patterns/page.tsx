import type { Metadata } from "next";
import { PAGES } from "@/lib/analytics/pages";
import { AnalyticsPage, type AnalyticsRouteProps } from "../_components/analytics-page";
import { BookingPatternsPageView } from "../_components/pages/booking-patterns-view";

export const metadata: Metadata = { title: `${PAGES["booking-patterns"].title} · Analytics` };

export default function Page({ searchParams }: AnalyticsRouteProps) {
  return <AnalyticsPage page="booking-patterns" searchParams={searchParams} View={BookingPatternsPageView} />;
}
