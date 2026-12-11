"use client";

import { useCallback, useRef, useState } from "react";
import { MapPinIcon, SearchIcon, PlusIcon, MinusIcon } from "lucide-react";
import { Map, MapMarker, MarkerContent, type MapRef } from "@/components/ui/map";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InlineLoader } from "@/components/dashboard/inline-loader";
import { COUNTRIES } from "@/app/(dashboard)/dashboard/listings/property/_lib/countries";
import { cn } from "@/lib/utils";
import { maptilerGeocodingUrl } from "@openbookings/maps";
import { countryCodeFor } from "../_lib/step-data";

const MAPTILER_KEY = process.env.NEXT_PUBLIC_MAPTILER_API_KEY ?? "";

interface GeocodeSuggestion {
  id: string;
  placeName: string;
  center: [number, number];
  street: string;
  city: string;
  country: string;
  postalCode: string;
}

export interface HotelLocationValues {
  streetAddress: string;
  city: string;
  /** An EU country code ("NL"); the geocoder's country name is mapped to it. */
  country: string;
  postalCode: string;
  coordinates: [number, number] | null;
}

type AddressField = "streetAddress" | "city" | "postalCode" | "country";

interface HotelLocationProps {
  values: HotelLocationValues;
  onChange: (values: Partial<HotelLocationValues>) => void;
  /** An address line lost focus or a search result was picked: a moment to save the draft. */
  onCommit?: (values: Partial<HotelLocationValues>) => void;
  errors?: Partial<Record<AddressField, string>>;
}

// ---------------------------------------------------------------------------
// Postal code regex (NL, DE, FR, US, UK, BE)
// ---------------------------------------------------------------------------
const POSTAL_CODE_RE = /\b([A-Z]{1,2}\d[A-Z\d]?\s\d[A-Z]{2}|\d{4,5}(?:\s?[A-Z]{2})?)\b/i;

function parseGeocodeFeature(feature: Record<string, unknown>): GeocodeSuggestion {
  const context = (feature.context as Array<{ id: string; text: string }>) ?? [];
  const postalCtx = context.find(
    (c) => c.id.startsWith("postcode") || c.id.startsWith("postal_code") || c.id.startsWith("zip")
  );
  const city =
    context.find((c) => c.id.startsWith("place") || c.id.startsWith("locality"))?.text ?? "";
  const country = context.find((c) => c.id.startsWith("country"))?.text ?? "";
  const placeName = (feature.place_name as string) ?? "";
  const postalCode = postalCtx?.text ?? POSTAL_CODE_RE.exec(placeName)?.[1] ?? "";
  const streetNum = (feature.address as string) ?? "";
  const streetName = (feature.text as string) ?? "";
  const street = streetNum ? `${streetName} ${streetNum}` : streetName;

  return {
    id: (feature.id as string) ?? String(Math.random()),
    placeName,
    center: feature.center as [number, number],
    street,
    city,
    country,
    postalCode,
  };
}

// ---------------------------------------------------------------------------
// Address search autocomplete
// ---------------------------------------------------------------------------
function AddressSearch({
  streetAddress,
  city,
  postalCode,
  country,
  errors,
  onSelect,
  onFieldChange,
  onFieldBlur,
}: {
  streetAddress: string;
  city: string;
  postalCode: string;
  country: string;
  errors?: Partial<Record<AddressField, string>>;
  onSelect: (s: GeocodeSuggestion) => void;
  onFieldChange: (field: AddressField, value: string) => void;
  onFieldBlur: () => void;
}) {
  const hasPrefilledAddress = Boolean(streetAddress && city);
  const [query, setQuery] = useState(() =>
    hasPrefilledAddress ? [streetAddress, city].filter(Boolean).join(", ") : ""
  );
  const [suggestions, setSuggestions] = useState<GeocodeSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [confirmed, setConfirmed] = useState(hasPrefilledAddress);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A failed save names an address line: show the lines, so it can be fixed.
  const hasErrors = Boolean(errors && Object.values(errors).some(Boolean));
  const showLines = confirmed || hasErrors;

  const search = useCallback(async (q: string) => {
    if (q.length < 3) { setSuggestions([]); return; }
    setLoading(true);
    try {
      const url = maptilerGeocodingUrl(q, MAPTILER_KEY);
      // No key, no search: the request could only fail.
      if (!url) { setSuggestions([]); return; }
      const res = await fetch(url);
      const data = await res.json();
      setSuggestions((data.features ?? []).map(parseGeocodeFeature));
      setOpen(true);
    } catch {
      // ignore network errors
    } finally {
      setLoading(false);
    }
  }, []);

  function handleInput(value: string) {
    setQuery(value);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => search(value), 380);
  }

  function handleSelect(s: GeocodeSuggestion) {
    setQuery(s.placeName);
    setOpen(false);
    setConfirmed(true);
    setSuggestions([]);
    onSelect(s);
  }

  return (
    <div className="relative flex flex-col gap-2">
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          id="address"
          type="text"
          placeholder="Search address…"
          value={query}
          onChange={(e) => handleInput(e.target.value)}
          onFocus={() => suggestions.length > 0 && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          className="h-10 pr-10 pl-8"
          autoComplete="off"
        />
        {loading && (
          <div className="absolute top-1/2 right-3 -translate-y-1/2">
            <InlineLoader label="Searching" size="sm" />
          </div>
        )}
      </div>

      {open && suggestions.length > 0 && (
        <div className="absolute top-11 z-50 w-full overflow-hidden rounded-lg border bg-popover shadow-sm">
          {suggestions.map((s) => (
            <button
              key={s.id}
              type="button"
              onMouseDown={(e) => { e.preventDefault(); handleSelect(s); }}
              className="flex w-full items-start gap-2.5 px-3 py-2.5 text-left text-sm transition-colors hover:bg-accent"
            >
              <MapPinIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <span>{s.placeName}</span>
            </button>
          ))}
        </div>
      )}

      {showLines ? (
        <div className="flex flex-col gap-2 pt-1">
          <Input
            placeholder="Street and number"
            aria-label="Street and number"
            value={streetAddress}
            onChange={(e) => onFieldChange("streetAddress", e.target.value)}
            onBlur={onFieldBlur}
            aria-invalid={!!errors?.streetAddress}
            className="h-10"
          />
          <div className="grid grid-cols-2 gap-2 md:grid-cols-[9rem_1fr_12rem]">
            <Input
              placeholder="Postal code"
              aria-label="Postal code"
              value={postalCode}
              onChange={(e) => onFieldChange("postalCode", e.target.value)}
              onBlur={onFieldBlur}
              aria-invalid={!!errors?.postalCode}
              className="h-10"
            />
            <Input
              placeholder="City"
              aria-label="City"
              value={city}
              onChange={(e) => onFieldChange("city", e.target.value)}
              onBlur={onFieldBlur}
              aria-invalid={!!errors?.city}
              className="h-10"
            />
            <Select value={country} onValueChange={(code) => onFieldChange("country", code)}>
              <SelectTrigger className="col-span-2 h-10! w-full md:col-span-1" aria-label="Country" aria-invalid={!!errors?.country}>
                <SelectValue placeholder="Country" />
              </SelectTrigger>
              <SelectContent>
                {COUNTRIES.map((c) => (
                  <SelectItem key={c.code} value={c.code}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirmed(true)}
          className="justify-self-start text-left text-xs text-muted-foreground underline decoration-line-strong underline-offset-4 hover:text-foreground"
        >
          Can&apos;t find it? Enter the address yourself
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * The hotel's address: search it, check the lines, see the pin on the map.
 * Moved here from the old wizard's address step and restyled in Console
 * tokens (DESIGN_SYSTEM D4: the map controls lost their blur).
 */
export function HotelLocation({ values, onChange, onCommit, errors }: HotelLocationProps) {
  const mapRef = useRef<MapRef>(null);

  function handleAddressSelect(s: GeocodeSuggestion) {
    const next = {
      streetAddress: s.street,
      city: s.city,
      country: countryCodeFor(s.country),
      postalCode: s.postalCode,
      coordinates: s.center,
    };
    onChange(next);
    onCommit?.(next);
    mapRef.current?.flyTo({ center: s.center, zoom: 16, duration: 900, essential: true });
  }

  function zoomIn() { mapRef.current?.zoomIn({ duration: 250 }); }
  function zoomOut() { mapRef.current?.zoomOut({ duration: 250 }); }

  const firstError = errors && (errors.streetAddress ?? errors.postalCode ?? errors.city ?? errors.country);

  return (
    <div className="flex flex-col gap-4">
      <AddressSearch
        streetAddress={values.streetAddress}
        city={values.city}
        postalCode={values.postalCode}
        country={values.country}
        errors={errors}
        onSelect={handleAddressSelect}
        onFieldChange={(field, value) => {
          onChange({ [field]: value });
          if (field === "country") onCommit?.({ country: value });
        }}
        onFieldBlur={() => onCommit?.({})}
      />
      {firstError && (
        <p role="alert" className="text-sm text-destructive">
          {firstError}
        </p>
      )}

      <div className="relative h-64 overflow-hidden rounded-xl border border-line-strong md:h-72">
        <Map
          ref={mapRef}
          center={values.coordinates ?? [8, 46]}
          zoom={values.coordinates ? 15 : 2}
        >
          {values.coordinates && (
            <MapMarker longitude={values.coordinates[0]} latitude={values.coordinates[1]}>
              <MarkerContent>
                <svg xmlns="http://www.w3.org/2000/svg" width="28" height="36" viewBox="0 0 24 30" fill="none" aria-hidden>
                  <path
                    d="M12 0C7.03 0 3 4.03 3 9c0 6.75 9 21 9 21s9-14.25 9-21c0-4.97-4.03-9-9-9z"
                    className="fill-primary"
                  />
                  <circle cx="12" cy="9" r="3.5" className="fill-primary-foreground" />
                </svg>
              </MarkerContent>
            </MapMarker>
          )}
        </Map>

        {!values.coordinates && (
          // A functional scrim over the map until there is a pin (DESIGN_SYSTEM §5).
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/70 backdrop-blur-sm">
            <div className="flex size-12 items-center justify-center rounded-full border bg-card">
              <MapPinIcon className="size-6 text-muted-foreground" />
            </div>
            <p className="text-sm text-muted-foreground">Search an address to place the pin</p>
          </div>
        )}

        {/* Zoom controls: flat Console fills, no blur (D4). */}
        <div className="absolute right-4 bottom-4 z-10 flex flex-col overflow-hidden rounded-lg border border-border shadow-sm">
          <button
            type="button"
            onClick={zoomIn}
            aria-label="Zoom in"
            className={cn(
              "flex size-9 items-center justify-center bg-card/90 text-muted-foreground transition-colors",
              "hover:bg-accent hover:text-foreground",
            )}
          >
            <PlusIcon className="size-4" strokeWidth={2} />
          </button>
          <div className="h-px bg-border" />
          <button
            type="button"
            onClick={zoomOut}
            aria-label="Zoom out"
            className={cn(
              "flex size-9 items-center justify-center bg-card/90 text-muted-foreground transition-colors",
              "hover:bg-accent hover:text-foreground",
            )}
          >
            <MinusIcon className="size-4" strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  );
}
