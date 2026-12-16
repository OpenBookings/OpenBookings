"use client";

import { useId, useState } from "react";
import posthog from "posthog-js";
import FocusOverlay from "@/components/plug-in/FocusOverlay";
import { Calendar05 } from "@/components/plug-in/DatePicker";
import { SearchBar, type RecentSearchesProp } from "@/components/plug-in/SearchBar";
import { GuestSelector } from "@/components/plug-in/GuestSelector";
import { SearchLight } from "@/components/search/SearchLight";
import { Spinner } from "@/components/ui/spinner";
import { compactDateRange, compactGuests, shortDate } from "@/components/search/search-bar-labels";
import { localToday, withCurrentDates } from "@/lib/search/recent-searches";
import { searchBlocker, type SearchBlocker } from "@/lib/search/search-request";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/lib/use-media-query";
import {
  CalendarIcon,
  PersonIcon,
  MagnifyingGlassIcon,
} from "@/components/Icons";

/** A cell of the bar: holds a field and the message under it. */
const CELL = "relative flex min-w-0 sm:flex-2";

/** A field of the bar: a tinted cell on phones, a plain segment of the row from sm up. */
const FIELD =
  "flex flex-1 items-center gap-2 min-w-0 px-3 py-3 sm:px-4 rounded-xl text-left cursor-pointer bg-white/5 sm:bg-transparent hover:bg-white/10 transition-colors";

/** The field a refused search names: a faint white ring. Never amber or red. */
const FIELD_FLAGGED =
  "bg-white/12 sm:bg-white/12 hover:bg-white/12 shadow-[inset_0_0_0_1.5px_rgba(255,255,255,0.6)]";

/**
 * Why the bar refused to search, with an arrow pointing up at the field it names.
 * From sm up it floats under that field, over the page. On phones it is a row of
 * the bar's grid, so it pushes the rows below down and covers no control.
 */
function FieldMessage({ id, message, floating }: { id: string; message: string; floating: boolean }) {
  return (
    <div
      id={id}
      role="alert"
      className={cn(
        "pointer-events-none rounded-[10px] bg-white/95 px-3.5 py-2.5 text-sm font-medium text-[#111114] shadow-[0_8px_24px_rgba(0,0,0,0.25)] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-1",
        floating
          ? "absolute top-full left-0 z-10 mt-3 w-max max-w-[min(20rem,calc(100vw-3rem))]"
          : "relative col-span-2 mt-1.5 mb-1 justify-self-start max-w-full",
      )}
    >
      <span aria-hidden className="absolute -top-[5px] left-5 size-2.5 rotate-45 rounded-[2px] bg-white/95" />
      {message}
    </div>
  );
}

/** A refused search: what stopped it, the field's value then, and which press of Search it was. */
type Blocked = { blocker: SearchBlocker; value: string; attempt: number };

interface SearchBarOverlayProps {
  destination: string;
  setDestination: (value: string) => void;
  checkIn: string;
  setCheckIn: (value: string) => void;
  checkOut: string;
  setCheckOut: (value: string) => void;
  adults: number;
  setAdults: (value: number) => void;
  childCount: number;
  setChildCount: (value: number) => void;
  infants: number;
  setInfants: (value: number) => void;
  rooms: number;
  setRooms: (value: number) => void;
  openSearchBar: boolean;
  setOpenSearchBar: (open: boolean) => void;
  openDatePicker: boolean;
  setOpenDatePicker: (open: boolean) => void;
  openGuestSelector: boolean;
  setOpenGuestSelector: (open: boolean) => void;
  /** Runs only when the bar's values make a search; otherwise the bar says what is missing. */
  onSearch: () => void;
  /** Coordinates the search carries (a hand-typed /search URL): with them a place name isn't needed. */
  lat?: string | null;
  lon?: string | null;
  isDirty?: boolean;
  /** A search is running: a light follows the bar's border and the button spins. */
  isSearching?: boolean;
  /**
   * The guest's last searches, listed while the destination field is empty. Picking one
   * runs it straight away: it always has a destination, and both dates or neither.
   */
  recent?: RecentSearchesProp;
}

export function SearchBarOverlay({
  destination,
  setDestination,
  checkIn,
  setCheckIn,
  checkOut,
  setCheckOut,
  adults,
  setAdults,
  childCount,
  setChildCount,
  infants,
  setInfants,
  rooms,
  setRooms,
  openSearchBar,
  setOpenSearchBar,
  openDatePicker,
  setOpenDatePicker,
  openGuestSelector,
  setOpenGuestSelector,
  onSearch,
  lat = null,
  lon = null,
  isDirty = true,
  isSearching = false,
  recent,
}: SearchBarOverlayProps) {
  // A changed search can be sent while another runs, so then the button is itself again.
  const showSpinner = isSearching && !isDirty;
  const messageId = useId();
  // Same breakpoint as `sm`: where the bar is one row and the message can float.
  const wide = useMediaQuery("(min-width: 640px)", true);

  const fieldValue = (field: SearchBlocker["field"]) =>
    field === "destination" ? destination : `${checkIn}/${checkOut}`;

  // The message goes as soon as the field it names changes.
  const [blocked, setBlocked] = useState<Blocked | null>(null);
  if (blocked && fieldValue(blocked.blocker.field) !== blocked.value) setBlocked(null);
  const flagged = (field: SearchBlocker["field"]) => blocked?.blocker.field === field;

  function search() {
    if (!isDirty) return;
    const blocker = searchBlocker({
      destination,
      checkIn,
      checkOut,
      adults,
      children: childCount,
      infants,
      rooms,
      lat,
      lon,
    });
    if (blocker) {
      // A new key each press, so the message is announced and shown again.
      setBlocked({ blocker, value: fieldValue(blocker.field), attempt: (blocked?.attempt ?? 0) + 1 });
      return;
    }
    setBlocked(null);
    posthog.capture("search_initiated", {
      destination,
      check_in: checkIn,
      check_out: checkOut,
      adults,
      children: childCount,
      infants,
      rooms,
    });
    onSearch();
  }

  const recentList: RecentSearchesProp | undefined = recent && {
    items: recent.items,
    onClear: recent.onClear,
    onPick: (picked) => {
      // Picked from a list read earlier: on a page left open overnight its check-in can
      // have passed since. Then it runs without dates rather than with a past arrival.
      const r = withCurrentDates(picked, localToday(new Date()));
      setBlocked(null);
      posthog.capture("search_initiated", {
        destination: r.destination,
        check_in: r.checkIn,
        check_out: r.checkOut,
        adults: r.adults,
        children: r.children,
        infants: r.infants,
        rooms: r.rooms,
        source: "recent",
      });
      recent.onPick(r);
    },
  };

  // Rendered in one place only, so there is one alert and one id: inside the field's
  // cell from sm up, or as the grid row after the field's row on phones.
  const message = (field: SearchBlocker["field"], floating: boolean) =>
    blocked && flagged(field) && wide === floating ? (
      <FieldMessage key={blocked.attempt} id={messageId} message={blocked.blocker.message} floating={floating} />
    ) : null;

  const formatDate = (date: Date): string => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  return (
    <>
      {/* One row from sm up. On phones there is no room for three fields and a
          button side by side, so it stacks: where, then dates | guests, then Search. */}
      {/* z-10: the message under a field lies over the blurred controls that follow the bar. */}
      <div className="relative z-10 bg-black/30 backdrop-blur-2xl rounded-2xl border border-white/20 shadow-2xl p-2">
        <SearchLight active={isSearching} />
        <div className="grid grid-cols-2 gap-1.5 sm:flex sm:items-stretch sm:gap-0">

          {/* Destination */}
          <div className={`${CELL} col-span-2`}>
            <button
              type="button"
              data-testid="search-destination"
              aria-describedby={flagged("destination") ? messageId : undefined}
              className={cn(FIELD, flagged("destination") && FIELD_FLAGGED)}
              onClick={() => {
                posthog.capture("destination_search_opened");
                setOpenSearchBar(true);
              }}
            >
              <MagnifyingGlassIcon />
              <span className={`text-sm font-medium truncate ${destination ? "text-white" : "text-white/40"}`}>
                {destination || "Where are you going?"}
              </span>
            </button>
            {message("destination", true)}
          </div>
          {message("destination", false)}

          <div className="hidden sm:block w-px bg-white/15 my-2 mx-2 shrink-0" />

          {/* Date Picker */}
          <div className={CELL}>
            <button
              type="button"
              data-testid="search-dates"
              aria-describedby={flagged("dates") ? messageId : undefined}
              className={cn(FIELD, flagged("dates") && FIELD_FLAGGED)}
              onClick={() => {
                posthog.capture("date_picker_opened");
                setOpenDatePicker(true);
              }}
            >
              <CalendarIcon />
              <span className={`text-sm font-medium truncate ${checkIn || checkOut ? "text-white" : "text-white/40"}`}>
                <span className="sm:hidden">{compactDateRange(checkIn, checkOut)}</span>
                <span className="hidden sm:inline">
                  {checkIn ? shortDate(checkIn) : "Check-in"}
                  {" — "}
                  {checkOut ? shortDate(checkOut) : "Check-out"}
                </span>
              </span>
            </button>
            {message("dates", true)}
          </div>

          <div className="hidden sm:block w-px bg-white/15 my-2 mx-2 shrink-0" />

          {/* Guests Selector */}
          <div className={CELL}>
            <button
              type="button"
              data-testid="search-guests"
              className={FIELD}
              onClick={() => {
                posthog.capture("guest_selector_opened");
                setOpenGuestSelector(true);
              }}
            >
              <PersonIcon />
              <span className="text-sm text-white font-medium truncate">
                <span className="sm:hidden">{compactGuests(adults, childCount, infants, rooms)}</span>
                <span className="hidden sm:inline">
                  {adults} {adults === 1 ? "adult" : "adults"} · {childCount} {childCount === 1 ? "child" : "children"}
                  {infants > 0 && <> · {infants} {infants === 1 ? "infant" : "infants"}</>} · {rooms} {rooms === 1 ? "room" : "rooms"}
                </span>
              </span>
            </button>
          </div>
          {/* On phones, after the dates | guests row; its arrow points at the dates, the left cell. */}
          {message("dates", false)}

          {/* Search Button */}
          <button
            type="button"
            disabled={!isDirty}
            aria-label={showSpinner ? "Searching" : undefined}
            className={`relative col-span-2 sm:ml-2 px-6 py-3 rounded-xl font-semibold transition-all text-sm shrink-0 ${
              isDirty
                ? "bg-white/95 text-gray-900 hover:bg-white shadow-lg hover:shadow-xl sm:hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
                : showSpinner
                  ? "bg-white/95 text-gray-900 shadow-lg cursor-default"
                  : "bg-white/20 text-white/40 cursor-not-allowed"
            }`}
            onClick={search}
          >
            {/* The word keeps its place under the spinner, so the bar doesn't move. */}
            <span className={showSpinner ? "invisible" : undefined}>Search</span>
            {showSpinner && (
              <span className="absolute inset-0 grid place-items-center">
                <Spinner role={undefined} aria-label={undefined} aria-hidden className="size-5 motion-reduce:animate-none" />
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Overlays */}
      <FocusOverlay open={openSearchBar} onClose={() => setOpenSearchBar(false)} label="Choose a destination">
        <div>
          <SearchBar
            value={destination}
            onChange={(value: string) => setDestination(value)}
            onSearch={() => setOpenSearchBar(false)}
            placeholder="Where are you going?"
            recent={recentList}
          />
        </div>
      </FocusOverlay>

      <FocusOverlay open={openDatePicker} onClose={() => setOpenDatePicker(false)} label="Choose dates" doneButton>
        <div onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
          <Calendar05
            checkIn={checkIn}
            checkOut={checkOut}
            onDateChange={(range) => {
              setCheckIn(range?.from ? formatDate(range.from) : "");
              setCheckOut(range?.to ? formatDate(range.to) : "");
            }}
          />
        </div>
      </FocusOverlay>

      <FocusOverlay open={openGuestSelector} onClose={() => setOpenGuestSelector(false)} label="Choose guests and rooms" doneButton>
        <div onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
          <GuestSelector
            initial={{ adults, children: childCount, infants, rooms }}
            onChange={(next) => {
              setAdults(next.adults);
              setChildCount(next.children);
              setInfants(next.infants);
              setRooms(next.rooms);
            }}
          />
        </div>
      </FocusOverlay>
    </>
  );
}
