"use client";

import {
  Bell,
  BookOpen,
  CalendarDays,
  HandCoins,
  LayoutDashboard,
  LifeBuoy,
  PencilSparkles,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";
import type { SwitchableProperty } from "@openbookings/authz";
import type { AccessLevel, NavKey } from "@openbookings/authz/nav-access";
import type * as React from "react";
import { useState } from "react";

import { NavMain, type NavItem } from "@/components/dashboard/sidebar-08/nav-main";
import {
  NavSecondary,
  type NavSecondaryItem,
} from "@/components/dashboard/sidebar-08/nav-secondary";
import { NavUser } from "@/components/dashboard/sidebar-08/nav-user";
import { NotificationsDialog } from "@/components/dashboard/sidebar-08/notifications-dialog";
import { PropertySwitcher } from "@/components/dashboard/sidebar-08/property-switcher";
import { SidebarSearch } from "@/components/dashboard/sidebar-08/sidebar-search";
import {
  type AttentionKey,
  useNavAttention,
} from "@/components/dashboard/sidebar-08/use-nav-attention";
import { WhatsNewDialog } from "@/components/dashboard/sidebar-08/whats-new-dialog";
import { useOptionalSupport } from "@/components/support/support-provider";
import { PAGE_IDS, PAGES } from "@/lib/analytics/pages";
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
    title: "Finance",
    url: "#",
    icon: HandCoins,
    items: [
      { title: "Payouts", url: "/dashboard/finance", navKey: "payouts" },
      { title: "Billing", url: "/dashboard/finance/billing", navKey: "billing" },
    ],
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
    ],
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
  ...props
}: React.ComponentProps<typeof Sidebar> & {
  /** Every hotel the user can switch to (lib/current-property.ts). */
  properties: SwitchableProperty[];
  /** The hotel on screen, or null when the user has none yet. */
  current: SwitchableProperty | null;
  /** What the role at the current hotel may open (lib/page-access.ts). */
  access: Record<NavKey, AccessLevel>;
  reviewsWaiting?: number;
}) {
  const { counts, markSeen } = useNavAttention();
  const support = useOptionalSupport();
  const { setOpenMobile } = useSidebar();
  const [openDialog, setOpenDialog] = useState<AttentionKey | null>(null);

  const openAttentionDialog = (key: AttentionKey) => {
    markSeen(key);
    setOpenDialog(key);
  };

  const navSecondary: NavSecondaryItem[] = [
    {
      title: "Notifications",
      type: "dialog",
      icon: Bell,
      attention: counts.notifications > 0,
      onSelect: () => openAttentionDialog("notifications"),
    },
    {
      title: "What's New",
      type: "dialog",
      icon: Sparkles,
      attention: counts.whatsNew > 0,
      onSelect: () => openAttentionDialog("whatsNew"),
    },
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
    {
      title: "Documentation",
      type: "external",
      url: "https://docs.openbookings.co",
      icon: BookOpen,
    },
  ];

  return (
    <>
      <Sidebar variant="inset" collapsible="icon" {...props}>
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem className="flex items-center gap-1">
              <PropertySwitcher properties={properties} current={current} />
              <SidebarTrigger className="shrink-0 group-data-[collapsible=icon]:mx-auto" />
            </SidebarMenuItem>
          </SidebarMenu>
          <SidebarSearch />
        </SidebarHeader>
        <SidebarContent>
          <NavMain
            items={withCounts(navMain, reviewsWaiting)}
            access={access}
            hotelName={current?.propertyName ?? null}
          />
          <NavSecondary items={navSecondary} className="mt-auto" />
        </SidebarContent>
        <SidebarFooter>
          <NavUser />
        </SidebarFooter>
      </Sidebar>
      <NotificationsDialog
        open={openDialog === "notifications"}
        onOpenChange={(open) => setOpenDialog(open ? "notifications" : null)}
      />
      <WhatsNewDialog
        open={openDialog === "whatsNew"}
        onOpenChange={(open) => setOpenDialog(open ? "whatsNew" : null)}
      />
    </>
  );
}
