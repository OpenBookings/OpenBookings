import { formatDateRange } from "@/components/search/stay-poster-data";
import type { SearchCriteria } from "./search-request";

export const RECENT_SEARCHES_KEY = "ob_recent_searches";
export const MAX_RECENT_SEARCHES = 5;
export const RECENT_SEARCH_DAYS = 90;

/** A search kept on the device. Coordinates are not kept: the name is enough to search again. */
export type RecentSearch = Omit<SearchCriteria, "lat" | "lon"> & { savedAt: number };

type RecentStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isCount(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0;
}

function parseEntry(raw: unknown): RecentSearch | null {
  if (!raw || typeof raw !== "object") return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.destination !== "string" || !e.destination.trim()) return null;
  if (typeof e.checkIn !== "string" || typeof e.checkOut !== "string") return null;
  for (const d of [e.checkIn, e.checkOut]) if (d && !DATE.test(d)) return null;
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

/**
 * The kept searches, newest first. `today` is the guest's local date, YYYY-MM-DD.
 * Expired and invalid entries are deleted from storage, not only hidden.
 */
export function readRecentSearches(storage: RecentStorage, today: string, now: number): RecentSearch[] {
  const { entries, dropped } = load(storage, now);
  if (dropped) store(storage, entries);
  const shown = entries.map((e) => (e.checkIn && e.checkIn < today ? { ...e, checkIn: "", checkOut: "" } : e));
  return dedupe(shown).slice(0, MAX_RECENT_SEARCHES);
}

export function saveRecentSearch(storage: RecentStorage, s: SearchCriteria, now: number): void {
  if (!s.destination.trim()) return;
  try {
    const entry: RecentSearch = {
      destination: s.destination.trim(),
      checkIn: s.checkIn,
      checkOut: s.checkOut,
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
  const dates = r.checkIn && r.checkOut ? formatDateRange(r.checkIn, r.checkOut) : null;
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
