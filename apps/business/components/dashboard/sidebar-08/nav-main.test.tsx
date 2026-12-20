import { describe, expect, test } from "bun:test";
import type { AccessLevel, NavKey } from "@openbookings/authz/nav-access";
import { HandCoins, LayoutDashboard, PencilSparkles, Users } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { mockModules } from "@/lib/mock-modules";

await mockModules(import.meta.dir, {
  "next/navigation": () => ({
    // About is open, so its pages render.
    usePathname: () => "/dashboard/finance/billing",
    useRouter: () => ({}),
    useSearchParams: () => new URLSearchParams(),
  }),
});

const { NavMain, cantOpenReason, MUTED_REASON } = await import("./nav-main");
type NavItem = import("./nav-main").NavItem;
const { SidebarProvider } = await import("@/components/ui/sidebar");

const items = [
  { title: "Overview", url: "/dashboard", icon: LayoutDashboard, navKey: "overview" as const },
  {
    title: "Stripe",
    url: "https://dashboard.stripe.com",
    icon: HandCoins,
    navKey: "payouts" as const,
    external: true,
  },
  {
    title: "About",
    url: "#",
    icon: PencilSparkles,
    items: [
      { title: "Rooms", url: "/dashboard/listings/rooms", navKey: "rooms" as const },
      { title: "Billing", url: "/dashboard/finance/billing", navKey: "billing" as const },
    ],
  },
  { title: "Team", url: "/dashboard/team", icon: Users, navKey: "team" as const },
];

const open: Record<NavKey, AccessLevel> = {
  overview: "edit",
  reservations: "edit",
  messages: "edit",
  reviews: "edit",
  property: "edit",
  rooms: "edit",
  rates: "edit",
  pricingRules: "edit",
  channelManager: "edit",
  analytics: "edit",
  payouts: "edit",
  billing: "edit",
  team: "edit",
};

function render(access: Record<NavKey, AccessLevel>, navItems: NavItem[] = items) {
  return renderToStaticMarkup(
    <SidebarProvider>
      <NavMain items={navItems} access={access} hotelName="Hotel Aurora" />
    </SidebarProvider>,
  );
}

describe("NavMain", () => {
  test("greys out nav items whose access is none", () => {
    const html = render({ ...open, overview: "none", rooms: "none", billing: "view" });
    // Greyed: no link to follow, marked disabled, still focusable.
    expect(html).not.toContain('href="/dashboard"');
    expect(html).not.toContain('href="/dashboard/listings/rooms"');
    expect(html.split('aria-disabled="true"').length - 1).toBe(2);
    expect(html.split('tabindex="0"').length - 1).toBe(2);
    // "view" still opens.
    expect(html).toContain('href="/dashboard/finance/billing"');
    expect(html).toContain('href="/dashboard/team"');
    expect(html).toContain("Overview");
    expect(html).toContain("Rooms");
  });

  test("with full access every item is a link", () => {
    const html = render(open);
    expect(html).toContain('href="/dashboard"');
    expect(html).toContain('href="/dashboard/finance/billing"');
    expect(html).not.toContain('aria-disabled="true"');
  });

  test("a group whose every page is greyed is muted but still opens", () => {
    const html = render({ ...open, rooms: "none", billing: "none" });
    expect(html.split('data-muted="true"').length - 1).toBe(2); // the header and its toggle
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain("Rooms");
    expect(html).toContain("Billing");
  });

  test("a group with one page that opens stays normal", () => {
    expect(render({ ...open, rooms: "none", billing: "view" })).not.toContain('data-muted="');
  });

  test("an external item opens in a new tab", () => {
    const html = render(open);
    expect(html).toContain('href="https://dashboard.stripe.com"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("(opens in a new tab)");
  });

  test("an external item the role can't open is greyed, with no link to Stripe", () => {
    const html = render({ ...open, payouts: "none" });
    expect(html).not.toContain('href="https://dashboard.stripe.com"');
    expect(html).toContain("Stripe");
  });

  test("the tooltip names the hotel and the page", () => {
    expect(cantOpenReason("Hotel Aurora", "Payouts")).toBe("Your role at Hotel Aurora can't open Payouts.");
  });

  describe("before the first booking (decision 22)", () => {
    const muted: NavItem[] = (items as NavItem[]).map((item) =>
      item.title === "About"
        ? { ...item, items: item.items!.map((sub) => ({ ...sub, muted: true })) }
        : item.title === "Team"
          ? { ...item, muted: true }
          : item,
    );

    test("muted pages are greyed but still links, with the reason for screen readers", () => {
      const html = render(open, muted);
      expect(html).toContain('href="/dashboard/listings/rooms"');
      expect(html).toContain('href="/dashboard/finance/billing"');
      expect(html).toContain('href="/dashboard/team"');
      // Not the no-access grey: nothing is disabled.
      expect(html).not.toContain('aria-disabled="true"');
      // The group header and its toggle, two pages and Team.
      expect(html.split('data-muted="true"').length - 1).toBe(5);
      expect(html.split(`(${MUTED_REASON})`).length - 1).toBe(3);
    });

    test("the reason", () => {
      expect(MUTED_REASON).toBe("Fills up after your first booking");
    });

    test("nothing muted, nothing marked", () => {
      expect(render(open)).not.toContain(MUTED_REASON);
    });
  });
});
