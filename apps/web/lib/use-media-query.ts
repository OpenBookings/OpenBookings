"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether a media query matches, kept in step as the window changes. For what
 * CSS can't decide, such as how many months a calendar renders. On the server
 * and during hydration it answers `serverValue`.
 */
export function useMediaQuery(query: string, serverValue = false): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => serverValue,
  );
}
