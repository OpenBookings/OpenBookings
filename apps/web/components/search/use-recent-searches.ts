"use client";

import { useCookieConsent } from "@openbookings/analytics/client";
import { useCallback, useEffect, useState } from "react";
import {
  type RecentSearch,
  clearRecentSearches,
  readRecentSearches,
  saveRecentSearch,
} from "@/lib/search/recent-searches";
import type { SearchCriteria } from "@/lib/search/search-request";

/** The guest's local date as YYYY-MM-DD. */
function localToday(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * The last searches, kept in this browser only, and only once the guest accepted cookies.
 * Without that consent the list is empty; RecentSearchesConsentGate, in the root layout,
 * removes anything kept earlier, on every page.
 */
export function useRecentSearches(): {
  enabled: boolean;
  items: RecentSearch[];
  save: (s: SearchCriteria) => void;
  clear: () => void;
} {
  const { consent, loaded } = useCookieConsent();
  const enabled = consent === "accepted";
  const [items, setItems] = useState<RecentSearch[]>([]);

  useEffect(() => {
    // Without consent `items` stays empty; the consent gate deletes what was kept.
    if (!loaded || !enabled) return;
    const now = new Date();
    // localStorage only exists in the browser, so it is read after mount, never during render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setItems(readRecentSearches(localStorage, localToday(now), now.getTime()));
  }, [loaded, enabled]);

  const save = useCallback(
    (s: SearchCriteria) => {
      if (!enabled) return;
      const now = new Date();
      saveRecentSearch(localStorage, s, now.getTime());
      setItems(readRecentSearches(localStorage, localToday(now), now.getTime()));
    },
    [enabled],
  );

  const clear = useCallback(() => {
    clearRecentSearches(localStorage);
    setItems([]);
  }, []);

  return { enabled, items: enabled ? items : [], save, clear };
}
