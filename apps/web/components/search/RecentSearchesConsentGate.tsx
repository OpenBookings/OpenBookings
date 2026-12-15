"use client";

import { useCookieConsent } from "@openbookings/analytics/client";
import { useEffect } from "react";
import { clearRecentSearches, deviceStorage, shouldWipeRecentSearches } from "@/lib/search/recent-searches";

/**
 * Deletes the recent searches kept in this browser as soon as cookies are not
 * accepted: declined in the banner, switched off on /account/privacy, or the
 * choice expired. Renders nothing.
 *
 * Mounted in the root layout so this happens on every page, not only on the
 * pages with a search field.
 */
export function RecentSearchesConsentGate() {
  const { consent, loaded } = useCookieConsent();
  const wipe = shouldWipeRecentSearches(consent, loaded);

  useEffect(() => {
    // Blocked storage gives null (nothing kept to wipe); clearRecentSearches swallows the rest.
    const storage = wipe ? deviceStorage() : null;
    if (storage) clearRecentSearches(storage);
  }, [wipe]);

  return null;
}
