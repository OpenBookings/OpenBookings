"use client";

import { DOCS_URL } from "@openbookings/site-config";
import {
  BookOpen,
  CalendarDays,
  HandCoins,
  LayoutDashboard,
  LifeBuoy,
  PencilSparkles,
  TrendingUp,
  Users,
} from "lucide-react";
import type { SwitchableProperty } from "@openbookings/authz";
import type { AccessLevel, NavKey } from "@openbookings/authz/nav-access";
import type * as React from "react";

import { muteBeforeFirstBooking } from "@/components/dashboard/sidebar-08/muted-pages";
import { NavMain, type NavItem } from "@/components/dashboard/sidebar-08/nav-main";
import {
  NavSecondary,
  type NavSecondaryItem,
} from "@/components/dashboard/sidebar-08/nav-secondary";
import { NavUser } from "@/components/dashboard/sidebar-08/nav-user";
import { PropertySwitcher } from "@/components/dashboard/sidebar-08/property-switcher";
import { SidebarSearch } from "@/components/dashboard/sidebar-08/sidebar-search";
import { useOptionalSupport } from "@/components/support/support-provider";
import { PAGE_IDS, PAGES } from "@/lib/analytics/pages";
import { STRIPE_DASHBOARD_URL } from "@/lib/stripe-dashboard";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";

const navMain: NavItem[] = [
  {
    title: "Overview",
    url: "/dashboard",
    icon: LayoutDashboard,
    navKey: "overview",
  },
  {
    title: "Bookings",
    url: "#",
    icon: CalendarDays,
    items: [
      { title: "Reservations", url: "/dashboard/bookings/reservations", navKey: "reservations" },
      { title: "Messages", url: "/dashboard/bookings/messages", navKey: "messages" },
      { title: "Reviews", url: "/dashboard/bookings/reviews", navKey: "reviews" },
    ],
  },
  {
    title: "Analytics",
    url: "#",
    icon: TrendingUp,
    items: PAGE_IDS.map((id) => ({ title: PAGES[id].title, url: PAGES[id].path, navKey: "analytics" })),
  },
  {
    title: "About",
    url: "#",
    icon: PencilSparkles,
    items: [
      { title: "R&A", url: "/dashboard/listings/rates-availability", navKey: "rates" },
      { title: "Pricing rules", url: "/dashboard/listings/pricing-rules", navKey: "pricingRules" },
      { title: "Property", url: "/dashboard/listings/property", navKey: "property" },
      { title: "Rooms", url: "/dashboard/listings/rooms", navKey: "rooms" },
      { title: "CM", url: "/dashboard/listings/channel-manager", navKey: "channelManager" },
      { title: "Billing", url: "/dashboard/finance/billing", navKey: "billing" },
    ],
  },
  {
    // Payouts, bank details, refunds and disputes all live in the host's own
    // Stripe Dashboard; a console page could only point there.
    title: "Stripe",
    url: STRIPE_DASHBOARD_URL,
    icon: HandCoins,
    navKey: "payouts",
    external: true,
  },
  {
    title: "Team",
    url: "/dashboard/team",
    icon: Users,
    navKey: "team",
  },
];

/** The nav with live counts filled in. */
function withCounts(items: NavItem[], reviewsWaiting: number): NavItem[] {
  return items.map((item) => ({
    ...item,
    items: item.items?.map((s) => (s.url === "/dashboard/bookings/reviews" ? { ...s, badge: reviewsWaiting } : s)),
  }));
}

export function DashboardSidebar({
  properties,
  current,
  access,
  reviewsWaiting = 0,
  currentLive,
  hasBookings = true,
  ...props
}: React.ComponentProps<typeof Sidebar> & {
  /** Every hotel the user can switch to (lib/current-property.ts). */
  properties: SwitchableProperty[];
  /** The hotel on screen, or null when the user has none yet. */
  current: SwitchableProperty | null;
  /** What the role at the current hotel may open (lib/page-access.ts). */
  access: Record<NavKey, AccessLevel>;
  reviewsWaiting?: number;
  /** Whether the current hotel is live (properties.is_active). */
  currentLive?: boolean;
  /** The organisation has had a booking; until then some pages are greyed (decision 22). */
  hasBookings?: boolean;
}) {
  const support = useOptionalSupport();
  const { setOpenMobile } = useSidebar();

  // No Notifications or What's New: booking, message and review news reaches
  // hosts by email, and product updates wait until there are enough to post
  // (decided 2026-11-29).
  const navSecondary: NavSecondaryItem[] = [
    // With support switched on this opens the panel (from any page, and from
    // the mobile sheet); otherwise it stays a link to the Support page.
    support
      ? {
          title: "Support",
          type: "dialog",
          icon: LifeBuoy,
          attention: support.hasUnread,
          onSelect: () => {
            setOpenMobile(false);
            support.openPanel();
          },
        }
      : { title: "Support", url: "/support", icon: LifeBuoy },
    ...(DOCS_URL ? [{ title: "Documentation", type: "external" as const, url: DOCS_URL, icon: BookOpen }] : []),
  ];

  return (
    <Sidebar variant="inset" collapsible="icon" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem className="flex items-center gap-1">
            <PropertySwitcher properties={properties} current={current} currentLive={currentLive} />
            <SidebarTrigger className="shrink-0 group-data-[collapsible=icon]:mx-auto" />
          </SidebarMenuItem>
        </SidebarMenu>
        <SidebarSearch />
      </SidebarHeader>
      <SidebarContent>
        <NavMain
          items={muteBeforeFirstBooking(withCounts(navMain, reviewsWaiting), hasBookings)}
          access={access}
          hotelName={current?.propertyName ?? null}
        />
        <NavSecondary items={navSecondary} className="mt-auto" />
      </SidebarContent>
      <SidebarFooter>
        <NavUser />
      </SidebarFooter>
    </Sidebar>
  );
}
