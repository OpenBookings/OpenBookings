import type { Metadata } from "next";
import { PAGES } from "@/lib/analytics/pages";
import { AnalyticsPage, type AnalyticsRouteProps } from "../_components/analytics-page";
import { PricingPageView } from "../_components/pages/pricing-view";

export const metadata: Metadata = { title: `${PAGES.pricing.title} · Analytics` };

export default function Page({ searchParams }: AnalyticsRouteProps) {
  return <AnalyticsPage page="pricing" searchParams={searchParams} View={PricingPageView} />;
}
