"use client";

import { useEffect, useLayoutEffect, useSyncExternalStore } from "react";
import { BACKDROP_COOKIE, BACKDROP_SCRIPT_ID } from "./backdrops";
import type { PageBackdrop } from "./backdrop-script";

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

// Earlier versions remembered the backdrop in localStorage and copied the
// image into the Cache API. Both are replaced by the cookie.
const LEGACY_STORAGE_KEY = "ob_backgrounds";
const LEGACY_CACHES = ["ob_backgrounds", "openbookings-backgrounds"];

function rememberBackdrop(id: string) {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${BACKDROP_COOKIE}=${encodeURIComponent(id)}; Max-Age=${ONE_YEAR_SECONDS}; Path=/; SameSite=Lax${secure}`;

  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // Storage blocked: nothing to clean up.
  }
  if (typeof caches !== "undefined") {
    for (const name of LEGACY_CACHES) void caches.delete(name).catch(() => {});
  }
}

const noSubscription = () => () => {};

/** The backdrop BACKDROP_SCRIPT picked for this page load; null in the server's HTML. */
export function usePageBackdrop(): PageBackdrop | null {
  return useSyncExternalStore(noSubscription, () => window.__obBackdrop ?? null, () => null);
}

/**
 * A page that ends in notFound() reaches the browser as an empty shell, and
 * React draws it, the <head> scripts included. Scripts added that way don't
 * run, so run this one from a new element.
 */
function runMissedScript() {
  if (window.__obBackdrop) return;
  const missed = document.getElementById(BACKDROP_SCRIPT_ID);
  if (!missed) return;
  const script = document.createElement("script");
  script.textContent = missed.textContent;
  document.head.appendChild(script).remove();
}

// React warns about useLayoutEffect in server HTML; there is no paint there.
const useBeforePaint = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Saves the backdrop BACKDROP_SCRIPT picked, unless it came from the cookie. Renders nothing. */
export function RememberPageBackdrop() {
  useBeforePaint(runMissedScript, []);
  useEffect(() => {
    const id = window.__obBackdrop?.id;
    if (id && !document.cookie.split("; ").includes(`${BACKDROP_COOKIE}=${id}`)) rememberBackdrop(id);
  }, []);

  return null;
}

/** The homepage's full-screen photo, fading in over its blurred preview. */
export function PhotoBackdrop() {
  // The script started it on a homepage load; this covers arriving from another page.
  useEffect(() => window.__obBackdrop?.show(), []);

  return (
    <div className="backdrop-photo absolute inset-0 overflow-hidden">
      <RememberPageBackdrop />
    </div>
  );
}

/**
 * For server-rendered pages that pick the backdrop from the cookie themselves:
 * stores a freshly picked id so the next visit shows the same photo. Render it
 * only when `getBackdrop` returned `persist: true`. It renders nothing.
 */
export function RememberBackdrop({ id }: { id: string }) {
  useEffect(() => {
    rememberBackdrop(id);
  }, [id]);

  return null;
}
