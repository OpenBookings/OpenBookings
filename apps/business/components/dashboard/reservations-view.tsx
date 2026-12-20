"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { InlineLoader } from "@/components/dashboard/inline-loader";
import { ReservationsTable } from "@/components/dashboard/reservations-table";
import { ReservationStatusBadge } from "@/components/dashboard/reservation-status";
import { ReservationDetailBody } from "@/components/dashboard/reservation-detail-panel";
import { HostBookingActions } from "@/components/dashboard/host-booking-actions";
import { GetHelpButton } from "@/components/support/get-help-button";
import { breakGlass } from "@/lib/reservations/break-glass";
import { bookingDeliveryAction } from "@/lib/apps/delivery-action";
import type { BookingDelivery } from "@/lib/apps/managed-view";
import { isUuid, shortBookingRef } from "@/lib/support/references";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import type { ReservationSummary } from "@/components/dashboard/reservation-types";
import type { GuestContact, HostReservation } from "@/lib/reservations/shape";

const DESKTOP_QUERY = "(min-width: 1024px)";

function subscribeToDesktopQuery(callback: () => void) {
  const mql = window.matchMedia(DESKTOP_QUERY);
  mql.addEventListener("change", callback);
  return () => mql.removeEventListener("change", callback);
}

function useIsDesktop() {
  return React.useSyncExternalStore(
    subscribeToDesktopQuery,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => false
  );
}

/** How long typing pauses before the search runs. */
const SEARCH_DELAY_MS = 250;
const MIN_SEARCH_LENGTH = 2;
const PAGE_SIZE = 12;

export function ReservationsView({
  reservations,
  total,
  search,
  shown,
  maxShown,
  selected,
  managed = false,
}: {
  /** The rows in view: the next bookings, or a search's matches. */
  reservations: HostReservation[];
  /** How many there are in all, so "Show more" knows when to stop. */
  total: number;
  /** The search the rows answer ("" for the next bookings). */
  search: string;
  /** How many rows were asked for (12, 24, …). */
  shown: number;
  /** The most rows "Show more" can reach. */
  maxShown: number;
  /** The booking open in the panel when it isn't one of the rows. */
  selected: HostReservation | null;
  /** The hotel is connected to SiteMinder: each booking shows whether it arrived there. */
  managed?: boolean;
}) {
  const isDesktop = useIsDesktop();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [navigating, startNavigation] = React.useTransition();

  // Selection lives in the URL: /dashboard/bookings/reservations?id=<booking>,
  // next to the search (?q=) and how many rows to show (?show=), so opening a
  // booking keeps the results under the panel and closing it leaves them there.
  const selectedId = searchParams.get("id");

  // Loaded with the page and refreshed after every action (router.refresh).
  const detail =
    selectedId === null
      ? null
      : (reservations.find((r) => r.id === selectedId) ?? (selected?.id === selectedId ? selected : null));
  const loading = false;

  /** Change some URL params and leave the rest; `null` removes one. */
  const setParams = (changes: Record<string, string | null>) => {
    const params = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) params.delete(key);
      else params.set(key, value);
    }
    const query = params.toString();
    startNavigation(() => {
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    });
  };

  // What's typed, ahead of the URL while typing pauses. Follows the URL when
  // it changes from elsewhere (⌘K hands a name over, Back, a link).
  const [text, setText] = React.useState(search);
  const sentRef = React.useRef(search);
  React.useEffect(() => {
    if (search !== sentRef.current) {
      sentRef.current = search;
      setText(search);
    }
  }, [search]);

  const runSearch = (value: string) => {
    const query = value.trim();
    const next = query.length >= MIN_SEARCH_LENGTH ? query : "";
    if (next === sentRef.current) return;
    sentRef.current = next;
    // A new search starts again at the first 12.
    setParams({ q: next || null, show: null });
  };

  React.useEffect(() => {
    const timer = setTimeout(() => runSearch(text), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
    // runSearch reads the latest params; only typing should restart the timer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  const inputRef = React.useRef<HTMLInputElement>(null);
  const clearSearch = () => {
    setText("");
    runSearch("");
    inputRef.current?.focus();
  };

  const showMore = () => setParams({ show: String(shown + PAGE_SIZE) });
  const hasMore = reservations.length < total;
  // "Show more" goes as far as the page will load; past that, a search narrows it.
  const atLimit = shown >= maxShown;
  const searching = search.length > 0;

  // Break the glass: the booking whose contact details are open, with the
  // details fetched for it and when. Any other booking (or closing the
  // panel) seals them again.
  const [opened, setOpened] = React.useState<{ id: string; contact: GuestContact; at: Date } | null>(null);
  const [breaking, setBreaking] = React.useState(false);
  const [glassError, setGlassError] = React.useState<{ id: string; message: string } | null>(null);
  const sealed = !detail || opened?.id !== detail.id;

  // Whether SiteMinder has the open booking, fetched when it opens and after
  // every refresh. Only on a hotel connected to SiteMinder.
  const [delivery, setDelivery] = React.useState<{ id: string; delivery: BookingDelivery | null } | null>(null);
  React.useEffect(() => {
    if (!managed || !detail || !isUuid(detail.id)) return;
    let live = true;
    const id = detail.id;
    bookingDeliveryAction(id)
      .then((result) => live && setDelivery({ id, delivery: result }))
      .catch(() => live && setDelivery({ id, delivery: null }));
    return () => {
      live = false;
    };
  }, [managed, detail]);
  // A booking id that is not a UUID is never fetched, so it shows no block
  // rather than a loader that never ends.
  const siteMinder =
    managed && detail && isUuid(detail.id)
      ? delivery?.id === detail.id
        ? { loading: false, delivery: delivery.delivery }
        : { loading: true, delivery: null }
      : null;

  const handleBreakGlass = async () => {
    if (!detail) return;
    const id = detail.id;
    setBreaking(true);
    setGlassError(null);
    try {
      const result = await breakGlass(id);
      if ("contact" in result) setOpened({ id, contact: result.contact, at: new Date() });
      else setGlassError({ id, message: result.error });
    } catch {
      setGlassError({ id, message: "Something went wrong. Please try again." });
    } finally {
      setBreaking(false);
    }
  };

  const select = (id: string | null) => {
    // Every change of booking, closing included, seals the glass again.
    setOpened(null);
    setGlassError(null);
    setParams({ id });
  };

  const handleSelect = (reservation: ReservationSummary) => {
    select(selectedId === reservation.id ? null : reservation.id);
  };

  const handleClose = () => select(null);

  const direction = isDesktop ? "right" : "bottom";

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 lg:px-6">
        <div className="flex shrink-0 flex-col gap-2.5">
          <div className="relative w-full max-w-sm">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={inputRef}
              type="search"
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape" && text) {
                  event.preventDefault();
                  clearSearch();
                }
                if (event.key === "Enter") runSearch(text);
              }}
              placeholder="Search by guest name or reference"
              aria-label="Search reservations by guest name or booking reference"
              autoComplete="off"
              spellCheck={false}
              className="h-9 w-full rounded-md border border-input bg-transparent pr-16 pl-8 text-sm outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring [&::-webkit-search-cancel-button]:hidden"
            />
            {text ? (
              <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-1">
                <Kbd className="hidden sm:inline-flex">Esc</Kbd>
                <Button type="button" variant="ghost" size="icon-xs" aria-label="Clear search" onClick={clearSearch}>
                  <X />
                </Button>
              </div>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 text-muted-foreground text-[13px]" aria-live="polite">
            {searching ? (
              <>
                <span>
                  <span className="font-medium text-foreground">
                    {total === 0 ? "No matches" : `${total} ${total === 1 ? "match" : "matches"}`} for “{search}”
                  </span>{" "}
                  · past and future, newest stay first
                </span>
                <span aria-hidden>·</span>
                <button
                  type="button"
                  onClick={clearSearch}
                  className="text-foreground underline underline-offset-4 hover:text-foreground/80"
                >
                  Back to what’s next
                </button>
              </>
            ) : (
              <span>
                <span className="font-medium text-foreground">Next up</span> · staying now, arriving today and later
              </span>
            )}
            {navigating ? <InlineLoader label="Loading reservations" size="sm" className="ml-1" /> : null}
          </div>
        </div>
        <div
          className={`min-h-0 flex-1 overflow-y-auto pb-4 transition-opacity ${navigating ? "opacity-60" : ""}`}
          aria-busy={navigating}
        >
          <ReservationsTable
            reservations={reservations}
            emptyMessage={searching ? `No reservations match “${search}”.` : "Nothing coming up."}
            emptyAction={
              searching ? undefined : { label: "Check your availability", href: "/dashboard/listings/rates-availability" }
            }
            selectedId={selectedId}
            onSelect={handleSelect}
            highlight={searching ? search : undefined}
          />
          {hasMore ? (
            <div className="flex flex-wrap items-center gap-3 pt-3">
              {atLimit ? null : (
                <Button type="button" variant="outline" size="sm" onClick={showMore} disabled={navigating}>
                  Show more
                </Button>
              )}
              <span className="text-muted-foreground text-xs tabular-nums">
                {reservations.length} of {total}
                {atLimit ? " · search by name or reference to find the rest" : null}
              </span>
            </div>
          ) : null}
        </div>
      </div>
      <Drawer
        // Vaul reads `direction` on mount, so remount when the breakpoint flips.
        key={direction}
        direction={direction}
        open={selectedId !== null}
        onOpenChange={(open) => {
          if (!open) handleClose();
        }}
      >
        <DrawerContent
          className={[
            // Inset "floating" panel instead of a flush full-height sidebar.
            "data-[vaul-drawer-direction=right]:inset-y-2",
            "data-[vaul-drawer-direction=right]:right-2",
            "data-[vaul-drawer-direction=right]:h-auto",
            "data-[vaul-drawer-direction=right]:w-[min(480px,calc(100vw-1rem))]",
            "data-[vaul-drawer-direction=right]:sm:max-w-none",
            "data-[vaul-drawer-direction=right]:overflow-hidden",
            "data-[vaul-drawer-direction=right]:rounded-lg",
            "data-[vaul-drawer-direction=right]:border",
            "data-[vaul-drawer-direction=right]:shadow-lg",
          ].join(" ")}
        >
          <DrawerHeader className="flex-row items-center justify-between gap-2 border-b">
            {loading ? (
              <InlineLoader label="Loading reservation" size="sm" />
            ) : (
              <div className="flex items-center gap-2">
                <DrawerTitle className="text-sm">
                  {detail ? detail.reference : "Reservation"}
                </DrawerTitle>
                {detail && <ReservationStatusBadge status={detail.status} />}
              </div>
            )}
            <DrawerDescription className="sr-only">
              Reservation details
            </DrawerDescription>
            <div className="flex items-center gap-1">
              {/* Links the booking (a UUID) so support sees which one. Hidden while support is off. */}
              {detail ? (
                <GetHelpButton
                  category="bookings"
                  // The panel can't be used over this modal sheet: close it first.
                  onBeforeOpen={handleClose}
                  iconOnly
                  variant="ghost"
                  size="icon-sm"
                  label="Get help with this booking"
                  linked={
                    isUuid(detail.id)
                      ? { type: "booking", id: detail.id, label: `Booking ${shortBookingRef(detail.id)}`, detail: "" }
                      : null
                  }
                />
              ) : null}
              <DrawerClose asChild>
                <Button variant="ghost" size="icon-sm" aria-label="Close details">
                  <X />
                </Button>
              </DrawerClose>
            </div>
          </DrawerHeader>
          <div className="flex-1 overflow-y-auto p-5 lg:p-6">
            {!detail ? (
              <p className="text-muted-foreground py-8 text-center text-sm">
                Reservation not found.
              </p>
            ) : (
              <ReservationDetailBody
                reservation={detail}
                siteMinder={siteMinder}
                seal={{
                  opened: sealed ? null : { contact: opened!.contact, at: opened!.at },
                  busy: breaking,
                  error: glassError?.id === detail.id ? glassError.message : null,
                  onBreak: handleBreakGlass,
                }}
              />
            )}
          </div>
          {!loading && detail && (
            <DrawerFooter className="border-t px-5 py-3">
              <HostBookingActions reservation={detail} />
            </DrawerFooter>
          )}
        </DrawerContent>
      </Drawer>
    </>
  );
}
