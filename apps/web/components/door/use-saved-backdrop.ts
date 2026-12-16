'use client';

import { useSyncExternalStore } from 'react';
import manifest from '@openbookings/images/manifest.json';
import { BACKDROP_COOKIE, parseBackdropManifest, type Backdrop } from '@openbookings/images';

// The copy of the manifest bundled with the app: an error page can't count on
// fetching the live one.
const BACKDROPS = parseBackdropManifest(manifest);

function savedBackdrop(): Backdrop | null {
  const prefix = `${BACKDROP_COOKIE}=`;
  const entry = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  if (!entry) return null;
  let id: string;
  try {
    id = decodeURIComponent(entry.slice(prefix.length));
  } catch {
    return null;
  }
  return BACKDROPS.find((b) => b.id === id) ?? null;
}

const noSubscription = () => () => {};

/**
 * The visitor's saved backdrop photo, for the client-rendered error pages.
 * Read-only, unlike useBackdrop: it never picks or stores a new one, so a
 * failing page can't change the visitor's photo. No saved photo, or one the
 * bundled list doesn't know: the plain dark backdrop.
 */
export function useSavedBackdrop(): Backdrop | null {
  return useSyncExternalStore(noSubscription, savedBackdrop, () => null);
}
