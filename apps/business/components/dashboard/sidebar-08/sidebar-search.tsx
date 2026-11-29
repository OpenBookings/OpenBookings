"use client";

import { Search } from "lucide-react";
import { useState } from "react";

import { CommandMenu02 } from "@/components/dashboard/command-menu-02";
import { Kbd } from "@/components/ui/kbd";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";

/**
 * Search lives in the sidebar, right under the hotel it searches, so the page
 * itself has no top bar. On the icon rail it is a single search icon. ⌘K opens
 * it from anywhere (the command menu registers the shortcut itself).
 */
export function SidebarSearch() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton
            tooltip="Search ⌘K"
            onClick={() => setOpen(true)}
            className="border border-sidebar-border bg-sidebar-accent/40 text-muted-foreground hover:text-sidebar-accent-foreground"
          >
            <Search />
            <span className="flex-1 truncate">Search</span>
            <Kbd className="group-data-[collapsible=icon]:hidden">⌘K</Kbd>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <CommandMenu02 open={open} onOpenChange={setOpen} />
    </>
  );
}
