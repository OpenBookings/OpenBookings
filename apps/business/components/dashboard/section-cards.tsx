import {
  IconCalendarClock,
  IconDoorEnter,
  IconDoorExit,
  IconUsers,
} from "@tabler/icons-react";

import { cn } from "@/lib/utils";
import {
  arrivingWithin,
  type ReservationBuckets,
  UPCOMING_WINDOW_DAYS,
} from "@/components/dashboard/reservation-types";

/**
 * The day at a glance: one raised strip of four figures. The number leads;
 * the icon is a small tinted badge on its corner that carries the figure's
 * state, with a short label underneath. The spectrum hairline along the top
 * is this view's one bit of light.
 */
export function SectionCards({ buckets, today }: { buckets: ReservationBuckets; today: string }) {
  const inHouseGuests = buckets.inHouse.reduce((sum, r) => sum + r.guests, 0);

  const cells = [
    {
      value: buckets.checkOuts.length,
      label: "Departures",
      icon: IconDoorExit,
      tone: "[--tone:var(--state-attention)]",
    },
    {
      value: buckets.checkIns.length,
      label: "Arrivals",
      icon: IconDoorEnter,
      tone: "[--tone:var(--state-positive)]",
    },
    {
      value: inHouseGuests,
      label: "Inhouse guests",
      /** A quarter of a phone is too narrow for the full label. */
      shortLabel: "Inhouse",
      icon: IconUsers,
      tone: "[--tone:var(--state-onsite)]",
    },
    {
      value: arrivingWithin(buckets.upcoming, UPCOMING_WINDOW_DAYS, today).length,
      label: `Next ${UPCOMING_WINDOW_DAYS} days`,
      icon: IconCalendarClock,
      tone: "[--tone:var(--state-neutral)]",
    },
  ];

  return (
    <div className="px-4 lg:px-6">
      <div className="relative overflow-hidden rounded-xl border bg-card">
        <div aria-hidden className="spectrum-hairline absolute inset-x-[8%] top-0" />
        <ul className="grid grid-cols-4">
          {cells.map((cell, i) => (
            <li
              key={cell.label}
              className={cn(
                "flex min-w-0 flex-col items-center gap-2 px-1 pt-[22px] pb-3.5 sm:gap-2.5 sm:px-4 sm:pt-7 sm:pb-5",
                cell.tone,
                i > 0 && "@xl/main:border-l",
              )}
            >
              <span className="relative">
                <span className="font-semibold text-[32px] text-[color-mix(in_oklch,var(--tone)_35%,var(--foreground))] tabular-nums leading-none sm:text-5xl">
                  {cell.value}
                </span>
                <span
                  aria-hidden
                  className="absolute -top-[9px] -right-[22px] grid size-[22px] place-items-center rounded-[7px] bg-[color-mix(in_oklch,var(--tone)_18%,var(--card))] text-(--tone) sm:-top-3 sm:-right-[30px] sm:size-[30px] sm:rounded-[9px]"
                >
                  <cell.icon className="size-[13px] sm:size-[17px]" stroke={1.9} />
                </span>
              </span>
              <span className="max-w-full truncate text-[11px] text-muted-foreground sm:text-[13px]">
                {cell.shortLabel ? (
                  <>
                    <span className="sm:hidden">{cell.shortLabel}</span>
                    <span className="hidden sm:inline">{cell.label}</span>
                  </>
                ) : (
                  cell.label
                )}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
