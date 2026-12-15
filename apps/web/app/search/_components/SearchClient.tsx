"use client";
import { Nav } from "@/components/nav";
import { FooterLinks } from "@/components/FooterLinks";
import { StayPosterCard } from "@/components/search/StayPosterCard";
import { StayPosterSkeleton } from "@/components/search/StayPosterSkeleton";
import {
  comparePrice,
  resultsListLabel,
  type PriceMode,
  type StayPosterData,
} from "@/components/search/stay-poster-data";
import { SearchBarOverlay } from "@/components/search/SearchBar";
import { useRecentSearches } from "@/components/search/use-recent-searches";
import type { RecentSearch } from "@/lib/search/recent-searches";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SlidersHorizontal } from "lucide-react";
import { GlassBackdrop } from "@/components/GlassBackdrop";
import type { Backdrop } from "@openbookings/images";
import { useBackdrop } from "@openbookings/images/react";
import { mapSearchResult, type HotelSearchApiResult } from "@/lib/search-results";
import {
  isDated,
  isSearchable,
  readSearch,
  searchApiQuery,
  searchFailure,
  searchHref,
  searchingLabel,
  stayQuery,
  type SearchCriteria,
  type SearchFailure,
} from "@/lib/search/search-request";
import { useSearchParams } from "next/navigation";
import posthog from "posthog-js";
import { useEffect, useMemo, useState, Suspense } from "react";

const NO_HOTELS: StayPosterData[] = [];

// 1072 = the 1120px content width minus the 24px side padding the page already has.
const RESULTS_GRID =
  "mx-auto grid w-full max-w-[1072px] grid-cols-1 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(260px,1fr))] sm:gap-x-8 sm:gap-y-10";

const PRICE_MODES: { mode: PriceMode; label: string }[] = [
  { mode: "total", label: "Total" },
  { mode: "night", label: "Per night" },
];

/** Most searches answer in about half a second; after this long, say that this one is slow. */
const SLOW_SEARCH_MS = 4000;

/** What came back for one request. A new search or a retry is a new request. */
type Answer = { request: string; hotels: StayPosterData[]; failure: SearchFailure | null };

/** Mount it per request (`key`): the clock starts when it mounts. */
function SearchingText({ label }: { label: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_SEARCH_MS);
    return () => clearTimeout(timer);
  }, []);
  return slow ? "Still searching. This is taking longer than usual." : label;
}

function SearchPageInner({ backdrops }: { backdrops: readonly Backdrop[] }) {
  const backdrop = useBackdrop(backdrops);
  // The URL is the search. Next.js keeps this page mounted when only the query
  // changes, so everything below has to follow it: a new search, and Back.
  const searchKey = useSearchParams().toString();
  const committed = useMemo(() => readSearch(new URLSearchParams(searchKey)), [searchKey]);

  const [destination, setDestination] = useState(committed.destination);
  const [checkIn, setCheckIn] = useState(committed.checkIn);
  const [checkOut, setCheckOut] = useState(committed.checkOut);
  const [adults, setAdults] = useState(committed.adults);
  const [childCount, setChildCount] = useState(committed.children);
  const [infants, setInfants] = useState(committed.infants);
  const [rooms, setRooms] = useState(committed.rooms);

  // Back and Forward change the search without the bar: fill it in again.
  const [filledFrom, setFilledFrom] = useState(committed);
  if (filledFrom !== committed) {
    setFilledFrom(committed);
    setDestination(committed.destination);
    setCheckIn(committed.checkIn);
    setCheckOut(committed.checkOut);
    setAdults(committed.adults);
    setChildCount(committed.children);
    setInfants(committed.infants);
    setRooms(committed.rooms);
  }

  const [openSearchBar, setOpenSearchBar] = useState(false);
  const [openDatePicker, setOpenDatePicker] = useState(false);
  const [openGuestSelector, setOpenGuestSelector] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState("top");

  // Resets to the all-in total on every visit; whether to remember it is still open.
  const [priceMode, setPriceMode] = useState<PriceMode>("total");
  const [retries, setRetries] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);

  // Loading is "no answer yet to the search in the URL", worked out rather than
  // stored: the old hotels are gone in the same render that changes the search,
  // and an older request that ends late can't switch it off.
  const request = isSearchable(committed) ? `${searchKey}#${retries}` : null;
  const current = answer !== null && answer.request === request ? answer : null;
  const isLoading = request !== null && current === null;
  const failure = current?.failure ?? null;
  const hotels = current?.hotels ?? NO_HOTELS;

  useEffect(() => {
    if (request === null) return;
    const controller = new AbortController();

    async function runSearch(request: string) {
      const fail = (failure: SearchFailure) => setAnswer({ request, hotels: [], failure });
      try {
        const res = await fetch(`/api/query?${searchApiQuery(committed)}`, { signal: controller.signal });
        if (!res.ok) {
          const body = await res.json().catch(() => null);
          if (!controller.signal.aborted) fail(searchFailure(res.status, body));
          return;
        }
        const results: HotelSearchApiResult[] = await res.json();
        if (controller.signal.aborted) return;
        setAnswer({ request, hotels: results.map(mapSearchResult), failure: null });
      } catch {
        if (!controller.signal.aborted) fail(searchFailure(null, null));
      }
    }

    runSearch(request);
    return () => controller.abort();
  }, [request, committed]);

  const stayLink = useMemo(() => stayQuery(committed), [committed]);
  // Without dates there are hotels but no prices: nothing to show per night or sort by.
  const dated = isDated(committed);

  const sortedHotels = useMemo(() => {
    const list = [...hotels];
    if (sortBy === "price_asc") return list.sort((a, b) => comparePrice(a, b, "asc"));
    if (sortBy === "price_desc") return list.sort((a, b) => comparePrice(a, b, "desc"));
    return list;
  }, [hotels, sortBy]);

  const isDirty =
    destination !== committed.destination ||
    checkIn !== committed.checkIn ||
    checkOut !== committed.checkOut ||
    adults !== committed.adults ||
    childCount !== committed.children ||
    infants !== committed.infants ||
    rooms !== committed.rooms;


  // Coordinates belong to the place the URL named, not to a newly picked one.
  const samePlace = destination === committed.destination;
  const lat = samePlace ? committed.lat : null;
  const lon = samePlace ? committed.lon : null;

  const recentSearches = useRecentSearches();

  /**
   * "Select dates" on an undated card: the bar's own date picker. It is a full-screen
   * overlay, so it shows wherever the guest has scrolled to. Under it the page jumps
   * back to the bar (no animation, it can't be seen), so Search is right there once the
   * picker closes. Before the overlay locks the page's scroll.
   */
  function selectDatesFromCard() {
    posthog.capture("date_picker_opened", { source: "card" });
    window.scrollTo({ top: 0, behavior: "instant" });
    setOpenDatePicker(true);
  }

  function performSearch(
    criteria: SearchCriteria = {
      destination,
      checkIn,
      checkOut,
      adults,
      children: childCount,
      infants,
      rooms,
      lat,
      lon,
    },
  ) {
    recentSearches.save(criteria);
    // Not router.push: the page is the same for every search, so asking the
    // server for it again would only add a wait. Next keeps useSearchParams in
    // step with the URL.
    window.history.pushState(null, "", searchHref(criteria));
  }

  /** A recent search fills the bar and runs as it was kept, without waiting for the state. */
  function pickRecent(r: RecentSearch) {
    setDestination(r.destination);
    setCheckIn(r.checkIn);
    setCheckOut(r.checkOut);
    setAdults(r.adults);
    setChildCount(r.children);
    setInfants(r.infants);
    setRooms(r.rooms);
    setOpenSearchBar(false);
    // Kept without coordinates: the place name is searched again.
    performSearch({
      destination: r.destination,
      checkIn: r.checkIn,
      checkOut: r.checkOut,
      adults: r.adults,
      children: r.children,
      infants: r.infants,
      rooms: r.rooms,
      lat: null,
      lon: null,
    });
  }

  return (
    <div className="min-h-screen px-4 py-20 pb-[100px] font-sans sm:px-6">
      <GlassBackdrop backdrop={backdrop} />

      <div className="flex flex-col">
        <Nav authError={authError} onDismissAuthError={() => setAuthError(null)} />

        {/* Searchbar + results bar — scrolls with content */}
        <div className="relative z-50 mx-auto w-full max-w-4xl">
          <SearchBarOverlay
            destination={destination}
            setDestination={setDestination}
            checkIn={checkIn}
            setCheckIn={setCheckIn}
            checkOut={checkOut}
            setCheckOut={setCheckOut}
            adults={adults}
            setAdults={setAdults}
            childCount={childCount}
            setChildCount={setChildCount}
            infants={infants}
            setInfants={setInfants}
            rooms={rooms}
            setRooms={setRooms}
            openSearchBar={openSearchBar}
            setOpenSearchBar={setOpenSearchBar}
            openDatePicker={openDatePicker}
            setOpenDatePicker={setOpenDatePicker}
            openGuestSelector={openGuestSelector}
            setOpenGuestSelector={setOpenGuestSelector}
            onSearch={() => performSearch()}
            recent={{ items: recentSearches.items, onPick: pickRecent, onClear: recentSearches.clear }}
            lat={lat}
            lon={lon}
            // A page without a search keeps Search pressable, so the bar can say what is missing.
            isDirty={isDirty || !isSearchable(committed)}
            isSearching={isLoading}
          />
          {/* Results bar */}
          <div className="mx-3 mt-3 mb-6 flex flex-wrap items-center justify-between gap-3">
            <p aria-live="polite" className="font-sans text-sm text-white/60">
              {isLoading ? (
                <SearchingText key={request} label={searchingLabel(committed)} />
              ) : current && !failure && dated ? (
                <>
                  We found{" "}
                  <span className="font-semibold text-white/90">{sortedHotels.length}</span>{" "}
                  {sortedHotels.length === 1 ? "place that fits" : "places that fit"} your search
                </>
              ) : current && !failure && sortedHotels.length > 0 ? (
                <>
                  <span className="font-semibold text-white/90">{sortedHotels.length}</span>{" "}
                  {sortedHotels.length === 1 ? "hotel" : "hotels"}
                  {committed.destination.trim() ? ` near ${committed.destination.trim()}` : ""}. Add your dates to
                  see prices.
                </>
              ) : null}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {dated && (
                <div
                  role="group"
                  aria-label="Show prices as"
                  className="flex h-9 items-center rounded-xl border border-white/20 bg-white/10 p-0.5 backdrop-blur-sm"
                >
                  {PRICE_MODES.map(({ mode, label }) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={priceMode === mode}
                      onClick={() => setPriceMode(mode)}
                      className={
                        priceMode === mode
                          ? "h-full rounded-[10px] bg-white px-3 font-sans text-sm text-[#111114] transition-colors"
                          : "h-full rounded-[10px] px-3 font-sans text-sm text-white/80 transition-colors hover:text-white"
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              <button className="flex h-9 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3 font-sans text-sm text-white/80 backdrop-blur-sm transition-colors hover:bg-white/15">
                <SlidersHorizontal className="h-4 w-4 text-white/50" />
                Filters
              </button>
              {dated && (
                <Select value={sortBy} onValueChange={setSortBy}>
                  <SelectTrigger className="h-9 w-44 rounded-xl border border-white/20 bg-white/10 font-sans text-sm text-white/80 backdrop-blur-sm focus:ring-0 focus:ring-offset-0 [&>svg]:text-white/50">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl border border-white/20 bg-[rgba(18,18,18,0.96)] backdrop-blur-md">
                    <SelectItem value="top" className="font-sans text-sm text-white/80 focus:bg-white/10 focus:text-white">Recommended</SelectItem>
                    <SelectItem value="price_asc" className="font-sans text-sm text-white/80 focus:bg-white/10 focus:text-white">Price: low to high</SelectItem>
                    <SelectItem value="price_desc" className="font-sans text-sm text-white/80 focus:bg-white/10 focus:text-white">Price: high to low</SelectItem>
                  </SelectContent>
                </Select>
              )}
            </div>
          </div>
        </div>

        {/* Results: 3 columns from 892px, 2 from 640px, 1 below (minmax 260px, 32px gaps). */}
        <div className="relative z-10">
          {isLoading ? (
            <ul aria-busy="true" aria-label="Loading stays" className={RESULTS_GRID}>
              {Array.from({ length: 6 }, (_, i) => (
                <li key={i}>
                  <StayPosterSkeleton index={i} />
                </li>
              ))}
            </ul>
          ) : failure ? (
            <div role="alert" className="flex flex-col items-center px-4 py-12 text-center">
              <h2 className="font-serif text-2xl text-balance text-white first-letter:uppercase">{failure.message}</h2>
              <p className="mt-2 font-sans text-sm text-white/60">
                {failure.canRetry
                  ? "Your destination, dates and guests are still filled in."
                  : "Change your search above and try again."}
              </p>
              {failure.canRetry && (
                <button
                  type="button"
                  onClick={() => setRetries((n) => n + 1)}
                  className="mt-5 h-11 rounded-xl bg-white/95 px-6 font-sans text-sm font-semibold text-gray-900 shadow-lg transition-colors hover:bg-white"
                >
                  Try again
                </button>
              )}
            </div>
          ) : sortedHotels.length === 0 ? (
            <p className="text-center font-sans text-sm text-white/60">
              {!current
                ? "Search for a destination to see available hotels."
                : dated
                  ? "No hotels matched your search. Try different dates or guest counts."
                  : "No hotels in this area yet."}
            </p>
          ) : (
            <ul aria-label={resultsListLabel(sortedHotels.length, committed.destination)} className={RESULTS_GRID}>
              {sortedHotels.map((stay, index) => (
                <li
                  key={stay.id}
                  style={{ animationDelay: `${Math.min(index, 5) * 50}ms` }}
                  className="fill-mode-backwards motion-safe:animate-in motion-safe:duration-500 motion-safe:fade-in motion-safe:slide-in-from-bottom-2"
                >
                  {/* The first row is above the fold at every width. */}
                  <StayPosterCard
                    stay={stay}
                    priceMode={priceMode}
                    href={`/p/${stay.slug}${stayLink}`}
                    priority={index < 3}
                    onSelectDates={selectDatesFromCard}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <FooterLinks />
    </div>
  );
}

const noop = () => {};

/**
 * What the cached HTML shows until the browser takes over: the same backdrop,
 * nav, search bar and skeletons as the real page. `useSearchParams` makes the
 * page above it browser-only, so without this the prerendered page was empty
 * and visitors saw black until all the JavaScript had run.
 */
function SearchPageFallback({ backdrops }: { backdrops: readonly Backdrop[] }) {
  const backdrop = useBackdrop(backdrops);
  return (
    <div className="min-h-screen px-4 py-20 pb-[100px] font-sans sm:px-6">
      <GlassBackdrop backdrop={backdrop} />
      <div className="flex flex-col">
        <Nav />
        <div className="relative z-50 mx-auto w-full max-w-4xl">
          <SearchBarOverlay
            destination=""
            setDestination={noop}
            checkIn=""
            setCheckIn={noop}
            checkOut=""
            setCheckOut={noop}
            adults={2}
            setAdults={noop}
            childCount={0}
            setChildCount={noop}
            infants={0}
            setInfants={noop}
            rooms={1}
            setRooms={noop}
            openSearchBar={false}
            setOpenSearchBar={noop}
            openDatePicker={false}
            setOpenDatePicker={noop}
            openGuestSelector={false}
            setOpenGuestSelector={noop}
            onSearch={noop}
          />
          <p className="mx-3 mt-3 mb-6 flex h-9 items-center font-sans text-sm text-white/60">Searching…</p>
        </div>
        <ul aria-busy="true" aria-label="Loading stays" className={`relative z-10 ${RESULTS_GRID}`}>
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i}>
              <StayPosterSkeleton index={i} />
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function SearchClient({ backdrops }: { backdrops: readonly Backdrop[] }) {
  return (
    <Suspense fallback={<SearchPageFallback backdrops={backdrops} />}>
      <SearchPageInner backdrops={backdrops} />
    </Suspense>
  );
}
