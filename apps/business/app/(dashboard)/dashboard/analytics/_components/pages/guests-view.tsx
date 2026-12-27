"use client";

import { BRAND_NAME } from "@openbookings/site-config";
import { formatCount, formatPercent } from "@/lib/analytics/format";
import type { PageData } from "@/lib/analytics/types";
import { ChartCard, WidgetGrid } from "../chart-card";
import { RankedBars } from "../charts/ranked-bars";
import { StackedBar } from "../charts/stacked-bar";
import { Stat, StatRow } from "../stat-row";

const bookings = (value: number) => `${formatCount(value)} ${value === 1 ? "booking" : "bookings"}`;
const partySize = (value: number | null) => (value === null ? "—" : `${value} ${value === 1 ? "guest" : "guests"}`);

export function GuestsPageView({ data }: { data: PageData<"guests"> }) {
  const { view } = data;
  const partial =
    view.windowStart !== null &&
    (view.windowStart > data.range.from || (data.comparison !== null && view.windowStart > data.comparison.from));

  return (
    <>
      <StatRow>
        <Stat
          label="Repeat bookers"
          widget={view.returning}
          format={(value) => formatPercent(value, 0)}
          info={`Share of bookings by someone who stayed with you before using the same ${BRAND_NAME} account, within the last 24 months. A guest who comes back with another account, or through another channel, isn't counted.`}
        />
        <Stat
          label="Median party size"
          widget={view.medianPartySize}
          format={partySize}
          info="Half of your bookings are for at least this many guests, adults and children together."
        />
      </StatRow>

      <WidgetGrid>
        <ChartCard
          title="Booker country"
          basis="booking"
          widget={view.countries}
          sampleUnit="guests"
        >
          {(rows) => <RankedBars rows={rows} format={bookings} />}
        </ChartCard>

        <ChartCard
          title="Who's in the booking"
          basis="booking"
          widget={view.groupTypes}
          sampleUnit="guests"
        >
          {(rows) => (
            <StackedBar
              rows={rows}
              format={(value) => formatCount(value)}
              summary={`Bookings by who's in them. ${rows.map((r) => `${r.label}: ${formatCount(r.value)}`).join(", ")}.`}
            />
          )}
        </ChartCard>
      </WidgetGrid>

      {partial && (
        <p className="px-4 text-muted-foreground text-xs lg:px-6">
          Guest details cover bookings made in the last 24 months.
        </p>
      )}

      <p className="px-4 text-muted-foreground text-xs lg:px-6">
        Booker country is the country in the booker&apos;s address. Groups under five guests show as Other, here and in
        the export, so no guest can be identified.
      </p>
    </>
  );
}
