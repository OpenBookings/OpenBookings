"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PhotoBackdrop, usePageBackdrop } from "@openbookings/images/react";
import { SELF_HOSTED } from "@openbookings/site-config";

import { SearchBarOverlay } from "@/components/search/SearchBar";
import { useRecentSearches } from "@/components/search/use-recent-searches";
import type { RecentSearch } from "@/lib/search/recent-searches";
import { searchHref, type SearchCriteria } from "@/lib/search/search-request";
import { Nav } from "@/components/nav";
import { FooterLinks } from "@/components/FooterLinks";


export function HomeClient() {
  const backdrop = usePageBackdrop();
  const router = useRouter();
  const [checkIn, setCheckIn] = useState("");
  const [checkOut, setCheckOut] = useState("");
  const [adults, setAdults] = useState(2);
  const [children, setChildren] = useState(0);
  const [infants, setInfants] = useState(0);
  const [rooms, setRooms] = useState(1);
  const [destination, setDestination] = useState("");

  const [openSearchBar, setOpenSearchBar] = useState(false);
  const [openDatePicker, setOpenDatePicker] = useState(false);
  const [openGuestSelector, setOpenGuestSelector] = useState(false);
  const recentSearches = useRecentSearches();

  function performSearch(
    criteria: SearchCriteria = {
      destination,
      checkIn,
      checkOut,
      adults,
      children,
      infants,
      rooms,
      lat: null,
      lon: null,
    },
  ) {
    recentSearches.save(criteria);
    router.push(searchHref(criteria));
  }

  /** A recent search fills the bar and runs as it was kept, without waiting for the state. */
  function pickRecent(r: RecentSearch) {
    setDestination(r.destination);
    setCheckIn(r.checkIn);
    setCheckOut(r.checkOut);
    setAdults(r.adults);
    setChildren(r.children);
    setInfants(r.infants);
    setRooms(r.rooms);
    setOpenSearchBar(false);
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
    <>
      <main className="min-h-screen text-white relative">
        {/* Background Image */}
        <div className="fixed inset-0 bg-black">
          <PhotoBackdrop />
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(to right, rgba(0,0,0,0.5) 0%, rgba(0,0,0,0.15) 35%, rgba(0,0,0,0) 100%)",
            }}
          ></div>
        </div>

        <Nav />

        {/* Main content - CTA slightly below center. On phones the search bar
            stacks and takes the lower half, so the title sits in the upper third. */}
        <div className="fixed inset-0 flex items-start pt-[22svh] sm:items-center sm:pt-0 justify-center z-10 pointer-events-none">
          <div className="text-center text-balance px-4 sm:translate-y-[12vh]" style={{ textShadow: "0 2px 24px rgba(0,0,0,0.85), 0 1px 6px rgba(0,0,0,0.6)" }}>
            <h1 className="font-serif text-5xl sm:text-6xl md:text-7xl font-bold tracking-tight mb-3 select-none">
              Discover <span className="backdrop-name" />
            </h1>
            {!SELF_HOSTED && (
              <h1 className="text-2xl sm:text-3xl md:text-4xl font-semibold tracking-tight ml-0.5 text-gray-300 select-none">
                Quick, Easy & Open-Source
              </h1>
            )}
          </div>
        </div>

        <div className="fixed bottom-16 sm:bottom-20 left-1/2 -translate-x-1/2 w-[calc(100vw-2rem)] max-w-4xl z-50">
          <SearchBarOverlay
            destination={destination}
            setDestination={setDestination}
            checkIn={checkIn}
            setCheckIn={setCheckIn}
            checkOut={checkOut}
            setCheckOut={setCheckOut}
            adults={adults}
            setAdults={setAdults}
            childCount={children}
            setChildCount={setChildren}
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
          />
        </div>

        <FooterLinks photoName={backdrop?.name} />
      </main>
    </>
  );
}
