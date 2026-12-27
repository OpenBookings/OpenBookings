import { RECENT_SEARCH_DAYS } from "@openbookings/analytics/consent-versions";
import { formatDateRange } from "@/components/search/stay-poster-data";
import { nightsBetween } from "@/lib/search-results";
import type { SearchCriteria } from "./search-request";

export const RECENT_SEARCHES_KEY = "ob_recent_searches";
export const MAX_RECENT_SEARCHES = 5;

/** A search kept on the device. Coordinates are not kept: the name is enough to search again. */
export type RecentSearch = Omit<SearchCriteria, "lat" | "lon"> & { savedAt: number };

type RecentStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const DAY_MS = 86_400_000;

/**
 * This browser's localStorage, or null where there is none: on the server, or when
 * the browser blocks site data and merely reading `window.localStorage` throws a
 * SecurityError. With null, recent searches do nothing; the search itself goes on.
 */
export function deviceStorage(): RecentStorage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Both dates and a real stay from one to the other. */
function hasStay(checkIn: string, checkOut: string): boolean {
  return nightsBetween(checkIn, checkOut) !== null;
}

function isCount(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0;
}

function parseEntry(raw: unknown): RecentSearch | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.destination !== "string" || !e.destination.trim()) return null;
  if (typeof e.checkIn !== "string" || typeof e.checkOut !== "string") return null;
  // Both dates and a real stay, or no dates at all.
  if ((e.checkIn || e.checkOut) && !hasStay(e.checkIn, e.checkOut)) return null;
  if (!isCount(e.adults) || !isCount(e.children) || !isCount(e.infants) || !isCount(e.rooms)) return null;
  if (typeof e.savedAt !== "number" || !Number.isFinite(e.savedAt)) return null;
  return {
    destination: e.destination,
    checkIn: e.checkIn,
    checkOut: e.checkOut,
    adults: e.adults,
    children: e.children,
    infants: e.infants,
    rooms: e.rooms,
    savedAt: e.savedAt,
  };
}

function sameSearch(a: Omit<RecentSearch, "savedAt">, b: Omit<RecentSearch, "savedAt">): boolean {
  return (
    a.destination.trim().toLowerCase() === b.destination.trim().toLowerCase() &&
    a.checkIn === b.checkIn &&
    a.checkOut === b.checkOut &&
    a.adults === b.adults &&
    a.children === b.children &&
    a.infants === b.infants &&
    a.rooms === b.rooms
  );
}

/** Newest first, without equal searches. Not filtered by age or date. */
function dedupe(items: RecentSearch[]): RecentSearch[] {
  const sorted = [...items].sort((a, b) => b.savedAt - a.savedAt);
  const out: RecentSearch[] = [];
  for (const item of sorted) if (!out.some((kept) => sameSearch(kept, item))) out.push(item);
  return out;
}

/** Saved no more than RECENT_SEARCH_DAYS ago, and not in the future. */
function isFresh(e: RecentSearch, now: number): boolean {
  return e.savedAt <= now && now - e.savedAt <= RECENT_SEARCH_DAYS * DAY_MS;
}

/**
 * The valid, unexpired entries in storage. `dropped` is true when storage held
 * anything else (an expired, future-dated or invalid entry, or unreadable data),
 * so the caller can write the list back without it.
 */
function load(storage: RecentStorage, now: number): { entries: RecentSearch[]; dropped: boolean } {
  let raw: string | null;
  try {
    raw = storage.getItem(RECENT_SEARCHES_KEY);
  } catch {
    return { entries: [], dropped: false };
  }
  if (raw === null) return { entries: [], dropped: false };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { entries: [], dropped: true };
    const entries = parsed.map(parseEntry).filter((e) => e !== null && isFresh(e, now)) as RecentSearch[];
    return { entries, dropped: entries.length !== parsed.length };
  } catch {
    return { entries: [], dropped: true };
  }
}

function store(storage: RecentStorage, entries: RecentSearch[]): void {
  try {
    if (entries.length === 0) storage.removeItem(RECENT_SEARCHES_KEY);
    else storage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(entries));
  } catch {
    // Storage full or blocked: recent searches are a convenience.
  }
}

/** The guest's local date as YYYY-MM-DD. */
export function localToday(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** A check-in before `today` (the guest's local date, YYYY-MM-DD). */
function datesPast(r: RecentSearch, today: string): boolean {
  return Boolean(r.checkIn) && r.checkIn < today;
}

/**
 * The search without its dates once the check-in has passed, so it runs undated
 * instead of asking for an arrival in the past. Used when a kept search is read,
 * and again when it is picked: a page left open overnight still lists yesterday's dates.
 */
export function withCurrentDates(r: RecentSearch, today: string): RecentSearch {
  return datesPast(r, today) ? { ...r, checkIn: "", checkOut: "" } : r;
}

/**
 * The kept searches, newest first. `today` is the guest's local date, YYYY-MM-DD.
 * Expired and invalid entries are deleted from storage, not only hidden.
 */
export function readRecentSearches(storage: RecentStorage, today: string, now: number): RecentSearch[] {
  const { entries, dropped } = load(storage, now);
  const past = (e: RecentSearch) => datesPast(e, today);
  const kept = entries.map((e) => withCurrentDates(e, today));
  // Dates already past are deleted as well, so they are not kept for the full 90 days.
  if (dropped || entries.some(past)) store(storage, dedupe(kept));
  return dedupe(kept).slice(0, MAX_RECENT_SEARCHES);
}

export function saveRecentSearch(storage: RecentStorage, s: SearchCriteria, now: number): void {
  if (!s.destination.trim()) return;
  try {
    // Dates a hand-typed URL got wrong are not kept; the place and guests still are.
    const dated = hasStay(s.checkIn, s.checkOut);
    const entry: RecentSearch = {
      destination: s.destination.trim(),
      checkIn: dated ? s.checkIn : "",
      checkOut: dated ? s.checkOut : "",
      adults: s.adults,
      children: s.children,
      infants: s.infants,
      rooms: s.rooms,
      savedAt: now,
    };
    // Expired entries are dropped before the list is capped.
    const next = dedupe([entry, ...load(storage, now).entries]).slice(0, MAX_RECENT_SEARCHES);
    store(storage, next);
  } catch {
    // Storage full or blocked: recent searches are a convenience.
  }
}

/**
 * Whether kept searches have to go: once the consent choice is known, they stay
 * only while cookies are accepted. Declined, never chosen or expired all wipe them.
 */
export function shouldWipeRecentSearches(consent: string | null, loaded: boolean): boolean {
  return loaded && consent !== "accepted";
}

export function clearRecentSearches(storage: RecentStorage): void {
  try {
    storage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // Nothing to do: there is nothing more we can remove.
  }
}

const counted = (n: number, one: string, many: string) => (n > 0 ? `${n} ${n === 1 ? one : many}` : null);

/** Two lines for the list: "Rome, Italy" and "15–17 Jan · 2 adults". */
export function recentSearchLines(r: RecentSearch): { place: string; detail: string } {
  const dates = hasStay(r.checkIn, r.checkOut) ? formatDateRange(r.checkIn, r.checkOut) : null;
  const guests =
    [
      counted(r.adults, "adult", "adults"),
      counted(r.children, "child", "children"),
      counted(r.infants, "infant", "infants"),
    ]
      .filter((p) => p !== null)
      .join(", ") || null;
  const rooms = r.rooms > 1 ? `${r.rooms} rooms` : null;
  return { place: r.destination.trim(), detail: [dates, guests, rooms].filter((p) => p !== null).join(" · ") };
}
