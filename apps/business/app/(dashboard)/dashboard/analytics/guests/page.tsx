import type { Metadata } from "next";
import { PAGES } from "@/lib/analytics/pages";
import { AnalyticsPage, type AnalyticsRouteProps } from "../_components/analytics-page";
import { GuestsPageView } from "../_components/pages/guests-view";

export const metadata: Metadata = { title: `${PAGES.guests.title} · Analytics` };

export default function Page({ searchParams }: AnalyticsRouteProps) {
  return <AnalyticsPage page="guests" searchParams={searchParams} View={GuestsPageView} />;
}
