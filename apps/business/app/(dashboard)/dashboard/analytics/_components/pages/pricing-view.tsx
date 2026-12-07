"use client";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatCents, formatCount, formatEuros, formatPercent } from "@/lib/analytics/format";
import { COMPARE_LABELS } from "@/lib/analytics/period";
import type { PageData } from "@/lib/analytics/types";
import { ChartCard, WIDE, WidgetGrid } from "../chart-card";
import { TimeLine } from "../charts/time-line";
import { Stat, StatRow } from "../stat-row";

export function PricingPageView({ data }: { data: PageData<"pricing"> }) {
  const { view } = data;
  const share = view.discounts.ok ? view.discounts.value.shareOfBookingsPct : null;
  const periodAdr = view.adr.ok ? view.adr.value.value : null;

  return (
    <>
      <StatRow>
        <Stat
          label="Average daily rate (ADR)"
          widget={view.adr}
          format={formatEuros}
          info="Room revenue divided by nights sold, for nights stayed in this period."
        />
        <Stat
          label="Discounts given"
          widget={view.discounts}
          format={formatEuros}
          info="The stay discounts from your pricing rules (such as weekly or last-minute), on bookings made in this period."
          note={share === null ? null : `On ${formatPercent(share, 0)} of bookings`}
        />
        <Stat
          label="Average discount"
          widget={view.discountDepth}
          format={formatPercent}
          info="How much a discounted booking was reduced by your pricing rules, as a share of its price before the discount, on average."
        />
      </StatRow>

      <WidgetGrid>
        <ChartCard
          title="ADR over time"
          basis="stay"
          widget={view.adrOverTime}
          className={WIDE}
        >
          {(points) => (
            <TimeLine points={points} label="ADR" compareLabel={COMPARE_LABELS[data.compare]} format={formatEuros} />
          )}
        </ChartCard>

        <ChartCard title="By rate plan" basis="booking" widget={view.byRatePlan}>
          {(rows) => (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Rate plan</TableHead>
                  <TableHead className="text-right">Bookings</TableHead>
                  <TableHead className="text-right">Nights</TableHead>
                  <TableHead className="text-right">ADR</TableHead>
                  <TableHead className="text-right">Revenue</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.key}>
                    <TableCell>{row.label}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCount(row.bookings)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCount(row.nights)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCents(row.adrCents)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCents(row.revenueCents)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </ChartCard>

        <ChartCard title="By weekday" basis="stay" widget={view.byWeekday}>
          {(rows) => (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Weekday</TableHead>
                    <TableHead className="text-right">Sold of offered</TableHead>
                    <TableHead className="text-right">ADR</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.weekday}>
                      <TableCell>{row.label}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatPercent(row.occupancyPct, 0)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatCents(row.adrCents)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {rows.some((row) => row.hint) ? (
                <ul className="mt-3 space-y-1 text-sm">
                  {rows
                    .filter((row) => row.hint)
                    .map((row) => (
                      <li key={row.weekday}>
                        {row.label}s: {formatPercent(row.occupancyPct, 0)} sold at {formatCents(row.adrCents)}
                        {periodAdr !== null ? `, below your ${formatCents(periodAdr)} average` : ""}.
                      </li>
                    ))}
                </ul>
              ) : null}
            </>
          )}
        </ChartCard>
      </WidgetGrid>
    </>
  );
}
