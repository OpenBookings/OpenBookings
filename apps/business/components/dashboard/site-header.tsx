"use client";

import { ChevronLeft } from "lucide-react";
import type * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useBreadcrumbLabels } from "@/components/dashboard/breadcrumb-labels";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

function formatSegment(segment: string): string {
  const words = segment.split("-").join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Where "back" goes from a page two or more levels into a section
 * (/dashboard/listings/rooms/[id] → Rooms), or null on a section's own pages,
 * which the sidebar already reaches in one click.
 */
export function backLink(
  pathname: string,
  labels: Record<string, string>,
): { href: string; label: string } | null {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length < 4) return null;
  const parent = segments.slice(0, -1);
  const segment = parent[parent.length - 1]!;
  return { href: `/${parent.join("/")}`, label: labels[segment] ?? formatSegment(segment) };
}

/**
 * The top of every console page. There is no bar on a desktop: the page title
 * is the page's own Gloock header, search sits in the sidebar, and the section
 * is lit in the menu. What is left:
 *
 * - on a phone, a slim bar with the menu button and the section name;
 * - on a deep page (a room, a pricing rule), one quiet link back up;
 * - a section's secondary actions ("Get help"), in the top-right corner.
 */
export function SiteHeader({ title, actions }: { title: string; actions?: React.ReactNode }) {
  const pathname = usePathname();
  const labels = useBreadcrumbLabels();
  const back = backLink(pathname, labels);

  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b px-4 md:hidden">
        <SidebarTrigger className="-ml-1" />
        <span className="truncate font-medium text-sm">{title}</span>
        {actions ? <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div> : null}
      </header>
      {back || actions ? (
        <div
          className={cn(
            "flex shrink-0 items-center gap-2 px-4 pt-3 lg:px-6 max-md:[&>[data-slot=header-actions]]:hidden",
            // Actions alone take no row of their own: they sit in the canvas corner.
            !back && "max-md:hidden md:absolute md:top-0 md:right-0 md:z-10",
          )}
        >
          {back ? (
            <Link
              href={back.href}
              className="-ml-1 inline-flex items-center gap-0.5 rounded-lg px-1 py-0.5 text-muted-foreground text-sm transition-colors hover:text-foreground"
            >
              <ChevronLeft className="size-4" aria-hidden />
              {back.label}
            </Link>
          ) : null}
          {actions ? (
            <div data-slot="header-actions" className="ml-auto flex shrink-0 items-center gap-2">
              {actions}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
