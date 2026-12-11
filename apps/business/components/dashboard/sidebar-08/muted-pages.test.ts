import { describe, expect, test } from "bun:test";
import { CalendarDays, LayoutDashboard, TrendingUp } from "lucide-react";
import { muteBeforeFirstBooking } from "./muted-pages";
import type { NavItem } from "./nav-main";

const items: NavItem[] = [
  { title: "Overview", url: "/dashboard", icon: LayoutDashboard },
  {
    title: "Bookings",
    url: "#",
    icon: CalendarDays,
    items: [
      { title: "Reservations", url: "/dashboard/bookings/reservations" },
      { title: "Messages", url: "/dashboard/bookings/messages" },
      { title: "Reviews", url: "/dashboard/bookings/reviews" },
    ],
  },
  {
    title: "Analytics",
    url: "#",
    icon: TrendingUp,
    items: [
      { title: "Performance", url: "/dashboard/analytics/performance" },
      { title: "Guests", url: "/dashboard/analytics/guests" },
    ],
  },
];

const mutedTitles = (list: NavItem[]) =>
  list.flatMap((i) => [...(i.muted ? [i.title] : []), ...(i.items ?? []).filter((s) => s.muted).map((s) => s.title)]);

describe("muteBeforeFirstBooking", () => {
  test("no booking yet: Reservations, Reviews and Analytics are muted", () => {
    expect(mutedTitles(muteBeforeFirstBooking(items, false))).toEqual([
      "Reservations",
      "Reviews",
      "Performance",
      "Guests",
    ]);
  });

  test("after the first booking nothing is", () => {
    expect(mutedTitles(muteBeforeFirstBooking(items, true))).toEqual([]);
  });

  test("links stay as they are", () => {
    const urls = (list: NavItem[]) => list.flatMap((i) => [i.url, ...(i.items ?? []).map((s) => s.url)]);
    expect(urls(muteBeforeFirstBooking(items, false))).toEqual(urls(items));
  });
});
