"use client";

import {
  IconArrowRight,
  IconAt,
  IconBuilding,
  IconCalendarEvent,
  IconDeviceDesktop,
  IconFileSearch,
  IconLogin,
  IconLogout,
  IconMessage,
  IconPlus,
  IconSearch,
  IconSettings,
} from "@tabler/icons-react";
import { useRouter } from "next/navigation";
import { defaultFilter } from "cmdk";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  type CommandMenuAction,
  commandMenuGroups,
} from "@/components/dashboard/command-menu-data";
import type { ReservationStatus } from "@/components/dashboard/reservation-types";
import { type BookingMatch, findBookingsByReference } from "@/lib/reservations/find-booking";
import { parseReferencePrefix } from "@/lib/reservations/reference-prefix";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

// Resolves the string icon names used in the JSON config to components.
const iconRegistry: Record<string, React.ComponentType<{ className?: string }>> = {
  "arrow-right": IconArrowRight,
  at: IconAt,
  building: IconBuilding,
  "device-desktop": IconDeviceDesktop,
  "file-search": IconFileSearch,
  login: IconLogin,
  logout: IconLogout,
  message: IconMessage,
  plus: IconPlus,
  settings: IconSettings,
};

const statusLabels: Record<ReservationStatus, string> = {
  confirmed: "Confirmed",
  checked_in: "In house",
  checked_out: "Checked out",
  pending: "Pending",
  cancelled: "Cancelled",
  no_show: "No-show",
};

const statusDotClasses: Record<ReservationStatus, string> = {
  confirmed: "bg-state-positive",
  checked_in: "bg-state-onsite",
  checked_out: "bg-muted-foreground",
  pending: "bg-state-attention",
  cancelled: "bg-muted-foreground",
  no_show: "bg-state-stopped",
};

const RESERVATIONS_PATH = "/dashboard/bookings/reservations";
/** Values of the items cmdk doesn't match itself: looked-up bookings and the name hand-off. */
const LOOKUP = "lookup:";
const HAND_OFF = "hand-off:";

const stayDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const stayDayWithYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
function formatStay(checkIn: string, checkOut: string): string {
  const day = (iso: string) => {
    const date = new Date(iso);
    return (date.getFullYear() === new Date().getFullYear() ? stayDay : stayDayWithYear).format(date);
  };
  return `${day(checkIn)} → ${day(checkOut)}`;
}

/**
 * Bookings first, the name hand-off last, everything else as cmdk would
 * match it. The looked-up bookings already match what was typed (the
 * server found them), so cmdk must not filter them out again.
 */
function filterItems(value: string, search: string, keywords?: string[]): number {
  if (value.startsWith(LOOKUP)) return 1;
  if (value.startsWith(HAND_OFF)) return 0.0001;
  return defaultFilter(value, search, keywords);
}

type CommandMenu02Props = {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

export function CommandMenu02({ open: controlledOpen, onOpenChange }: CommandMenu02Props = {}) {
  const router = useRouter();
  const [internalOpen, setInternalOpen] = useState(false);
  const [inputValue, setInputValue] = useState("");

  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;
  const setOpen = useCallback((value: boolean) => {
    if (isControlled) {
      onOpenChange?.(value);
    } else {
      setInternalOpen(value);
    }
  }, [isControlled, onOpenChange]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen(!open);
      }
    };

    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, [open, setOpen]);

  // ⌘K finds bookings by reference only. A name gets one row handing it to
  // the Reservations page, which searches names.
  const typed = inputValue.trim();
  const isReference = parseReferencePrefix(typed) !== null;
  // Some names also read as a reference ("Alice" is a11ce), so the hand-off
  // shows for anything with a letter and no digit, alongside any lookup.
  const handOff = typed.length >= 2 && /\p{L}/u.test(typed) && !/\d/.test(typed) ? typed : null;

  // Results are kept with the text they answer, so a lookup still on screen
  // from an earlier reference can never be opened for a newer one.
  const [lookup, setLookup] = useState<{ query: string; matches: BookingMatch[] }>({ query: "", matches: [] });
  const lookupRef = useRef(0);
  useEffect(() => {
    const request = ++lookupRef.current;
    if (!isReference) return;
    const timer = setTimeout(() => {
      findBookingsByReference(typed)
        .then((found) => {
          if (request === lookupRef.current) setLookup({ query: typed, matches: found });
        })
        .catch(() => {
          if (request === lookupRef.current) setLookup({ query: typed, matches: [] });
        });
    }, 150);
    return () => clearTimeout(timer);
  }, [typed, isReference]);
  const shownMatches = isReference && lookup.query === typed ? lookup.matches : [];

  const runAction = useCallback((action: CommandMenuAction) => {
    setOpen(false);
    if (action.type === "navigate" && action.href !== "#") {
      router.push(action.href);
    }
    // "command" actions are not wired up yet; they only close the menu.
  }, [router, setOpen]);

  return (
    <>
      <Dialog onOpenChange={setOpen} open={open}>
        <DialogHeader className="sr-only">
          <DialogTitle>Command Menu</DialogTitle>
          <DialogDescription>
            Use the command menu to navigate through the app.
          </DialogDescription>
        </DialogHeader>
        <DialogContent
          className="gap-0 overflow-hidden rounded-xl border-border/50 p-0 shadow-lg sm:max-w-lg"
          showCloseButton={false}
        >
          <Command filter={filterItems} className="flex h-full w-full flex-col overflow-hidden bg-popover **:data-[slot=command-input-wrapper]:h-auto **:data-[slot=command-input-wrapper]:grow **:data-[slot=command-input-wrapper]:border-0 **:data-[slot=command-input-wrapper]:px-0">
            <div className="flex h-12 items-center gap-2 border-border/50 border-b px-4">
              <CommandInput
                className="h-10 text-[15px]"
                onValueChange={setInputValue}
                placeholder="Booking reference, or type a command…"
                value={inputValue}
              />
              <button
                className="flex shrink-0 items-center"
                onClick={() => setOpen(false)}
                type="button"
              >
                <Kbd>Esc</Kbd>
              </button>
            </div>

            <CommandList className="max-h-100 py-2">
              <CommandEmpty>No results found.</CommandEmpty>

              {shownMatches.length > 0 && (
                <CommandGroup heading={shownMatches.length === 1 ? "Booking" : "Bookings"}>
                  {shownMatches.map((booking) => (
                    <CommandItem
                      className="mx-2 rounded-lg py-2.5"
                      key={booking.id}
                      onSelect={() =>
                        runAction({
                          type: "navigate",
                          href: `${RESERVATIONS_PATH}?id=${encodeURIComponent(booking.id)}`,
                        })
                      }
                      value={`${LOOKUP}${booking.id}`}
                    >
                      <IconCalendarEvent aria-hidden />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">
                          <strong className="font-semibold">
                            {booking.guestName}
                          </strong>
                          <span className="text-muted-foreground">
                            &nbsp;· {booking.reference}
                          </span>
                        </span>
                        <span className="truncate text-muted-foreground text-xs">
                          {booking.roomName} · {formatStay(booking.checkInDate, booking.checkOutDate)}
                        </span>
                      </span>
                      <span className="ml-auto flex shrink-0 items-center gap-1.5 text-muted-foreground text-xs">
                        <span
                          aria-hidden
                          className={cn(
                            "size-1.5 rounded-full",
                            statusDotClasses[booking.status]
                          )}
                        />
                        {statusLabels[booking.status]}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}

              {commandMenuGroups.map((group, groupIndex) => (
                <CommandGroup
                  heading={group.heading}
                  key={group.heading ?? groupIndex}
                >
                  {group.items.map((item) => {
                    const Icon = iconRegistry[item.icon] ?? IconArrowRight;
                    return (
                      <CommandItem
                        className="mx-2 rounded-lg py-2.5"
                        key={item.label}
                        keywords={item.keywords}
                        onSelect={() => runAction(item.action)}
                      >
                        <Icon aria-hidden />
                        {item.label.startsWith("Go to ") ? (
                          <span>
                            Go to&nbsp;
                            <strong className="font-semibold">
                              {item.label.slice("Go to ".length)}
                            </strong>
                          </span>
                        ) : (
                          item.label
                        )}
                        {item.shortcut && (
                          <KbdGroup className="ml-auto">
                            {item.shortcut.map((key) => (
                              <Kbd key={key}>{key}</Kbd>
                            ))}
                          </KbdGroup>
                        )}
                      </CommandItem>
                    );
                  })}
                </CommandGroup>
              ))}
              {handOff && (
                <CommandGroup heading="⌘K finds bookings by reference">
                  <CommandItem
                    className="mx-2 rounded-lg py-2.5"
                    onSelect={() =>
                      runAction({
                        type: "navigate",
                        href: `${RESERVATIONS_PATH}?q=${encodeURIComponent(handOff)}`,
                      })
                    }
                    value={`${HAND_OFF}${handOff}`}
                  >
                    <IconSearch aria-hidden />
                    <span className="truncate">
                      Search “<strong className="font-semibold">{handOff}</strong>” in Reservations
                    </span>
                  </CommandItem>
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </DialogContent>
      </Dialog>
    </>
  );
}
