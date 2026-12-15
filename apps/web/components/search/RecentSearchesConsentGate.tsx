"use client";

import { useCookieConsent } from "@openbookings/analytics/client";
import { useEffect } from "react";
import { clearRecentSearches, shouldWipeRecentSearches } from "@/lib/search/recent-searches";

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
    // clearRecentSearches swallows storage errors itself.
    if (wipe) clearRecentSearches(localStorage);
  }, [wipe]);

  return null;
}
