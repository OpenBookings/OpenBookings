"use client";

import { BRAND_NAME } from "@openbookings/site-config";
import { formatCount, formatPercent } from "@/lib/analytics/format";
import { COMPARE_LABELS } from "@/lib/analytics/period";
import type { PageData } from "@/lib/analytics/types";
import { ChartCard, WIDE, WidgetGrid } from "../chart-card";
import { Bars } from "../charts/bars";
import { TimeLine } from "../charts/time-line";
import { DateStrip } from "../date-strip";
import { Stat, StatRow } from "../stat-row";

const percent = (value: number | null) => formatPercent(value, 0);

export function OccupancyPageView({ data }: { data: PageData<"occupancy"> }) {
  const { view } = data;

  return (
    <>
      <StatRow>
        <Stat
          label="Sold of offered"
          widget={view.occupancy}
          format={percent}
          info={`Nights sold on ${BRAND_NAME} divided by the nights you offered here. It is not your hotel's occupancy: rooms you sell elsewhere aren't counted. Rooms marked out of order are left out; dates you closed for sale still count as offered.`}
        />
        <Stat label="Nights sold" widget={view.nightsSold} format={formatCount} />
        <Stat
          label="Nights offered"
          widget={view.nightsAvailable}
          format={formatCount}
          info={`Room nights you offered on ${BRAND_NAME} in this period, sold or not.`}
        />
        <Stat
          label="Unsold, next 30 days"
          widget={view.unsoldNext30}
          format={formatCount}
          info={`Nights you offer on ${BRAND_NAME} over the next 30 days that nobody has booked yet, counted from today. Dates you closed for sale count too, as they do in nights offered. The period does not change it.`}
        />
      </StatRow>

      <WidgetGrid>
        <ChartCard
          title={view.overTimeGranularity === "day" ? "Sold of offered, by day" : "Sold of offered, by week"}
          basis="stay"
          widget={view.overTime}
          className={WIDE}
        >
          {(points) => (
            <TimeLine
              points={points}
              label="Sold of offered"
              compareLabel={COMPARE_LABELS[data.compare]}
              format={percent}
            />
          )}
        </ChartCard>

        <ChartCard
          title="Next 90 days"
          basis="stay"
          note="Nights sold of offered, from today"
          widget={view.next90}
          emptyMessage="No rooms are available in the next 90 days."
          className={WIDE}
        >
          {(cells) => <DateStrip cells={cells} />}
        </ChartCard>

        {view.pace ? (
          <ChartCard
            title="Pace, next 13 weeks"
            basis="stay"
            note="Nights on the books vs. this point last year"
            widget={view.pace}
            emptyMessage="Nothing is on the books for the next 13 weeks yet."
          >
            {(points) => (
              <TimeLine
                points={points}
                label="On the books now"
                compareLabel="Same point last year"
                format={formatCount}
              />
            )}
          </ChartCard>
        ) : null}

        <ChartCard
          title="Sold of offered, by weekday"
          basis="stay"
          widget={view.byWeekday}
          // Paired with pace when there is one; alone it takes the full row.
          className={view.pace ? undefined : WIDE}
        >
          {(rows) => (
            <Bars
              rows={rows.map((row) => ({ ...row, label: row.label.slice(0, 3) }))}
              label="Sold of offered"
              format={percent}
              summary={`Sold of offered, by weekday. ${rows.map((r) => `${r.label} ${percent(r.value)}`).join(", ")}.`}
            />
          )}
        </ChartCard>
      </WidgetGrid>
    </>
  );
}
