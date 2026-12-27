"use client";

import { BRAND_NAME } from "@openbookings/site-config";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { formatEuros } from "@/lib/analytics/format";
import { COMPARE_LABELS } from "@/lib/analytics/period";
import type { PageData } from "@/lib/analytics/types";
import { ChartCard, WIDE, WidgetGrid } from "../chart-card";
import { RankedBars } from "../charts/ranked-bars";
import { TimeLine } from "../charts/time-line";
import { Stat, StatRow } from "../stat-row";

export function RevenuePageView({ data }: { data: PageData<"revenue"> }) {
  const { view } = data;
  const [dimension, setDimension] = React.useState<"room" | "plan">("room");

  return (
    <>
      <StatRow>
        <Stat
          label="Room revenue"
          widget={view.revenue}
          format={formatEuros}
          note="Booked in this period"
          info={`Net room revenue from bookings made on ${BRAND_NAME} in this period: excluding VAT, tourist tax and non-room fees, after discounts.`}
        />
        <Stat
          label="Room revenue, year to date"
          widget={view.yearToDate}
          format={formatEuros}
          note="Booked since 1 January"
          info={`Net room revenue from bookings made on ${BRAND_NAME} since 1 January. The period does not change it.`}
        />
        <Stat
          label="Average daily rate (ADR)"
          widget={view.adr}
          format={formatEuros}
          note="Stayed in this period"
          info="Room revenue divided by nights sold, for nights stayed in this period."
        />
        <Stat
          label="Revenue per night offered"
          widget={view.revpar}
          format={formatEuros}
          note="Stayed in this period"
          info={`Room revenue divided by the nights you offered on ${BRAND_NAME}, for nights in this period. Read next to ADR, it tells you whether weak revenue comes from a low price or from nights that didn't sell here.`}
        />
        <Stat
          label="Commission"
          widget={view.commission}
          format={formatEuros}
          info={`${BRAND_NAME}' commission on the bookings made in this period, as charged: your rate on the room price including VAT, rounded per booking and never on tourist tax. Revenue here is shown without VAT, so this is more than your rate times that figure. It includes commission on fees you kept from cancellations.`}
          href="/dashboard/finance/billing"
          hrefLabel="Invoices in Billing"
        />
      </StatRow>

      <WidgetGrid>
        <ChartCard
          title="Room revenue over time"
          basis="booking"
          widget={view.overTime}
          className={WIDE}
        >
          {(points) => (
            <TimeLine
              points={points}
              label="Room revenue"
              compareLabel={COMPARE_LABELS[data.compare]}
              format={formatEuros}
            />
          )}
        </ChartCard>

        <ChartCard
          title={dimension === "room" ? "Room revenue by room type" : "Room revenue by rate plan"}
          basis="booking"
          widget={dimension === "room" ? view.byRoomType : view.byRatePlan}
          className={WIDE}
          action={
            <div className="flex shrink-0 gap-1" role="group" aria-label="Break revenue down by">
              <Button
                variant={dimension === "room" ? "secondary" : "ghost"}
                size="sm"
                aria-pressed={dimension === "room"}
                onClick={() => setDimension("room")}
              >
                Room type
              </Button>
              <Button
                variant={dimension === "plan" ? "secondary" : "ghost"}
                size="sm"
                aria-pressed={dimension === "plan"}
                onClick={() => setDimension("plan")}
              >
                Rate plan
              </Button>
            </div>
          }
        >
          {(rows) => <RankedBars rows={rows} format={formatEuros} />}
        </ChartCard>
      </WidgetGrid>
    </>
  );
}
