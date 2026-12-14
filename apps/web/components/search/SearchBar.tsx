import posthog from "posthog-js";
import FocusOverlay from "@/components/plug-in/FocusOverlay";
import { Calendar05 } from "@/components/plug-in/DatePicker";
import { SearchBar } from "@/components/plug-in/SearchBar";
import { GuestSelector } from "@/components/plug-in/GuestSelector";
import { SearchLight } from "@/components/search/SearchLight";
import { Spinner } from "@/components/ui/spinner";
import { compactDateRange, compactGuests, shortDate } from "@/components/search/search-bar-labels";
import {
  CalendarIcon,
  PersonIcon,
  MagnifyingGlassIcon,
} from "@/components/Icons";

/** A field of the bar: a tinted cell on phones, a plain segment of the row from sm up. */
const FIELD =
  "flex items-center gap-2 min-w-0 px-3 py-3 sm:px-4 sm:flex-2 rounded-xl text-left cursor-pointer bg-white/5 sm:bg-transparent hover:bg-white/10 transition-colors";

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
  onSearch: () => void;
  isDirty?: boolean;
  /** A search is running: a light follows the bar's border and the button spins. */
  isSearching?: boolean;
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
  isDirty = true,
  isSearching = false,
}: SearchBarOverlayProps) {
  // A changed search can be sent while another runs, so then the button is itself again.
  const showSpinner = isSearching && !isDirty;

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
      <div className="relative bg-black/30 backdrop-blur-2xl rounded-2xl border border-white/20 shadow-2xl p-2">
        <SearchLight active={isSearching} />
        <div className="grid grid-cols-2 gap-1.5 sm:flex sm:items-stretch sm:gap-0">

          {/* Destination */}
          <button
            type="button"
            data-testid="search-destination"
            className={`${FIELD} col-span-2`}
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

          <div className="hidden sm:block w-px bg-white/15 my-2 mx-2 shrink-0" />

          {/* Date Picker */}
          <button
            type="button"
            data-testid="search-dates"
            className={FIELD}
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

          <div className="hidden sm:block w-px bg-white/15 my-2 mx-2 shrink-0" />

          {/* Guests Selector */}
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
            onClick={() => {
              if (!isDirty) return;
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
            }}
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
      <FocusOverlay open={openSearchBar} onClose={() => setOpenSearchBar(false)}>
        <div>
          <SearchBar
            value={destination}
            onChange={(value: string) => setDestination(value)}
            onSearch={() => setOpenSearchBar(false)}
            placeholder="Where are you going?"
          />
        </div>
      </FocusOverlay>

      <FocusOverlay open={openDatePicker} onClose={() => setOpenDatePicker(false)} doneButton>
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

      <FocusOverlay open={openGuestSelector} onClose={() => setOpenGuestSelector(false)} doneButton>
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
