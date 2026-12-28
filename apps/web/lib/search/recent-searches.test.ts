import { describe, expect, test } from "bun:test";
import { RECENT_SEARCH_DAYS } from "@openbookings/analytics/consent-versions";
import type { SearchCriteria } from "./search-request";
import {
  MAX_RECENT_SEARCHES,
  RECENT_SEARCHES_KEY,
  clearRecentSearches,
  deviceStorage,
  localToday,
  readRecentSearches,
  recentSearchLines,
  saveRecentSearch,
  shouldWipeRecentSearches,
  withCurrentDates,
} from "./recent-searches";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 15, 12);
const TODAY = "2026-12-15";

function search(over: Partial<SearchCriteria> = {}): SearchCriteria {
  return {
    destination: "Rome, Italy",
    checkIn: "2027-01-15",
    checkOut: "2027-01-17",
    adults: 2,
    children: 0,
    infants: 0,
    rooms: 1,
    lat: null,
    lon: null,
    ...over,
  };
}

describe("recent searches", () => {
  test("keeps the newest first and at most five", () => {
    const s = memoryStorage();
    for (let i = 0; i < 7; i++) saveRecentSearch(s, search({ destination: `Town ${i}` }), NOW + i);
    const items = readRecentSearches(s, TODAY, NOW + 10);
    expect(items).toHaveLength(MAX_RECENT_SEARCHES);
    expect(items.map((r) => r.destination)).toEqual(["Town 6", "Town 5", "Town 4", "Town 3", "Town 2"]);
  });

  test("saving an equal search again moves it to the top", () => {
    const s = memoryStorage();
    saveRecentSearch(s, search({ destination: "Rome" }), NOW);
    saveRecentSearch(s, search({ destination: "Paris" }), NOW + 1);
    saveRecentSearch(s, search({ destination: " rome " }), NOW + 2);
    const items = readRecentSearches(s, TODAY, NOW + 3);
    expect(items.map((r) => r.destination.trim())).toEqual(["rome", "Paris"]);
  });

  test("drops entries older than 90 days", () => {
    const s = memoryStorage();
    saveRecentSearch(s, search({ destination: "Old" }), NOW - (RECENT_SEARCH_DAYS + 1) * DAY);
    saveRecentSearch(s, search({ destination: "New" }), NOW - DAY);
    expect(readRecentSearches(s, TODAY, NOW).map((r) => r.destination)).toEqual(["New"]);
  });

  test("an expired entry is deleted from storage when the list is read", () => {
    const old = { ...search({ destination: "Old" }), savedAt: NOW - (RECENT_SEARCH_DAYS + 1) * DAY };
    const recent = { ...search({ destination: "New" }), savedAt: NOW - DAY };
    const s = memoryStorage({ [RECENT_SEARCHES_KEY]: JSON.stringify([recent, old]) });
    readRecentSearches(s, TODAY, NOW);
    expect(s.getItem(RECENT_SEARCHES_KEY)).not.toContain("Old");
    expect(s.getItem(RECENT_SEARCHES_KEY)).toContain("New");
  });

  test("reading removes the key once every entry has expired", () => {
    const old = { ...search({ destination: "Old" }), savedAt: NOW - (RECENT_SEARCH_DAYS + 1) * DAY };
    const s = memoryStorage({ [RECENT_SEARCHES_KEY]: JSON.stringify([old]) });
    expect(readRecentSearches(s, TODAY, NOW)).toEqual([]);
    expect(s.getItem(RECENT_SEARCHES_KEY)).toBeNull();
  });

  test("an expired entry is deleted from storage when a search is saved", () => {
    const old = { ...search({ destination: "Old" }), savedAt: NOW - (RECENT_SEARCH_DAYS + 1) * DAY };
    const s = memoryStorage({ [RECENT_SEARCHES_KEY]: JSON.stringify([old]) });
    saveRecentSearch(s, search({ destination: "New" }), NOW);
    expect(s.getItem(RECENT_SEARCHES_KEY)).not.toContain("Old");
    expect(s.getItem(RECENT_SEARCHES_KEY)).toContain("New");
  });

  test("an entry saved in the future is invalid, on read and on save", () => {
    const future = { ...search({ destination: "Future" }), savedAt: NOW + DAY };
    const s = memoryStorage({ [RECENT_SEARCHES_KEY]: JSON.stringify([future]) });
    expect(readRecentSearches(s, TODAY, NOW)).toEqual([]);
    expect(s.getItem(RECENT_SEARCHES_KEY)).toBeNull();
    const t = memoryStorage({ [RECENT_SEARCHES_KEY]: JSON.stringify([future]) });
    saveRecentSearch(t, search({ destination: "Now" }), NOW);
    expect(t.getItem(RECENT_SEARCHES_KEY)).not.toContain("Future");
  });

  test("invalid entries are deleted from storage when the list is read", () => {
    const good = { ...search(), savedAt: NOW };
    const s = memoryStorage({ [RECENT_SEARCHES_KEY]: JSON.stringify([{ destination: 3 }, good]) });
    readRecentSearches(s, TODAY, NOW);
    const stored = JSON.parse(s.getItem(RECENT_SEARCHES_KEY)!);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ destination: good.destination, savedAt: NOW });
  });

  test("a read that drops nothing leaves storage as it was", () => {
    const raw = JSON.stringify([{ ...search(), savedAt: NOW }]);
    const s = memoryStorage({ [RECENT_SEARCHES_KEY]: raw });
    readRecentSearches(s, TODAY, NOW);
    expect(s.getItem(RECENT_SEARCHES_KEY)).toBe(raw);
  });

  test("a past check-in loses its dates and merges with an equal dateless entry", () => {
    const s = memoryStorage();
    saveRecentSearch(s, search({ checkIn: "", checkOut: "" }), NOW - 2);
    saveRecentSearch(s, search({ checkIn: "2026-12-01", checkOut: "2026-12-03" }), NOW - 1);
    const items = readRecentSearches(s, TODAY, NOW);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ checkIn: "", checkOut: "" });
    expect(items[0]?.savedAt).toBe(NOW - 1);
  });

  test("a check-in of today is kept", () => {
    const s = memoryStorage();
    saveRecentSearch(s, search({ checkIn: TODAY, checkOut: "2026-12-16" }), NOW);
    expect(readRecentSearches(s, TODAY, NOW)[0]?.checkIn).toBe(TODAY);
  });

  test("corrupt storage reads as empty", () => {
    expect(readRecentSearches(memoryStorage({ [RECENT_SEARCHES_KEY]: "{nope" }), TODAY, NOW)).toEqual([]);
    expect(readRecentSearches(memoryStorage({ [RECENT_SEARCHES_KEY]: '{"a":1}' }), TODAY, NOW)).toEqual([]);
  });

  test("invalid entries are dropped", () => {
    const good = { ...search(), savedAt: NOW };
    const raw = JSON.stringify([{ destination: 3 }, null, good]);
    expect(readRecentSearches(memoryStorage({ [RECENT_SEARCHES_KEY]: raw }), TODAY, NOW)).toHaveLength(1);
  });

  test("does not save without a destination, nor keep coordinates", () => {
    const s = memoryStorage();
    saveRecentSearch(s, search({ destination: "  " }), NOW);
    expect(readRecentSearches(s, TODAY, NOW)).toEqual([]);
    saveRecentSearch(s, search({ lat: "1", lon: "2" }), NOW);
    expect(s.getItem(RECENT_SEARCHES_KEY)).not.toContain("lat");
  });

  test("swallows storage errors", () => {
    const broken = {
      getItem: () => {
        throw new Error("no");
      },
      setItem: () => {
        throw new Error("full");
      },
      removeItem: () => {
        throw new Error("no");
      },
    };
    expect(() => saveRecentSearch(broken, search(), NOW)).not.toThrow();
    expect(readRecentSearches(broken, TODAY, NOW)).toEqual([]);
    expect(() => clearRecentSearches(broken)).not.toThrow();
  });

  test("clear empties the list", () => {
    const s = memoryStorage();
    saveRecentSearch(s, search(), NOW);
    clearRecentSearches(s);
    expect(readRecentSearches(s, TODAY, NOW)).toEqual([]);
  });

  test("saving an impossible or reversed range keeps the search without dates", () => {
    for (const [checkIn, checkOut] of [
      ["2027-13-01", "2027-13-03"],
      ["2027-02-28", "2027-02-30"],
      ["2027-01-17", "2027-01-15"],
      ["2027-01-15", ""],
    ]) {
      const s = memoryStorage();
      saveRecentSearch(s, search({ checkIn, checkOut }), NOW);
      const stored = JSON.parse(s.getItem(RECENT_SEARCHES_KEY)!);
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ destination: "Rome, Italy", checkIn: "", checkOut: "" });
    }
  });

  test("a stored entry with an impossible date, one date, or check-out before check-in is dropped", () => {
    const good = { ...search({ destination: "Good" }), savedAt: NOW };
    const bad = [
      { ...search({ destination: "Month 13", checkIn: "2027-13-01", checkOut: "2027-13-03" }), savedAt: NOW },
      { ...search({ destination: "Feb 30", checkIn: "2027-02-28", checkOut: "2027-02-30" }), savedAt: NOW },
      { ...search({ destination: "Only in", checkIn: "2027-01-15", checkOut: "" }), savedAt: NOW },
      { ...search({ destination: "Only out", checkIn: "", checkOut: "2027-01-17" }), savedAt: NOW },
      { ...search({ destination: "Reversed", checkIn: "2027-01-17", checkOut: "2027-01-15" }), savedAt: NOW },
      { ...search({ destination: "Same day", checkIn: "2027-01-15", checkOut: "2027-01-15" }), savedAt: NOW },
    ];
    const s = memoryStorage({ [RECENT_SEARCHES_KEY]: JSON.stringify([good, ...bad]) });
    expect(readRecentSearches(s, TODAY, NOW).map((r) => r.destination)).toEqual(["Good"]);
    const stored = JSON.parse(s.getItem(RECENT_SEARCHES_KEY)!);
    expect(stored.map((r: { destination: string }) => r.destination)).toEqual(["Good"]);
  });

  test("lines never throw on impossible or partial dates, and leave them out", () => {
    for (const [checkIn, checkOut] of [
      ["2027-13-01", "2027-13-03"],
      ["2027-02-28", "2027-02-30"],
      ["2027-01-15", ""],
      ["", "2027-01-17"],
      ["2027-01-17", "2027-01-15"],
      ["soon", "later"],
    ]) {
      const r = { ...search({ destination: "Rome", checkIn, checkOut }), savedAt: NOW };
      expect(() => recentSearchLines(r)).not.toThrow();
      expect(recentSearchLines(r)).toEqual({ place: "Rome", detail: "2 adults" });
    }
  });

  test("a past check-in's dates are removed from storage too, not only from the list", () => {
    const past = { ...search({ checkIn: "2026-12-01", checkOut: "2026-12-03" }), savedAt: NOW - DAY };
    const s = memoryStorage({ [RECENT_SEARCHES_KEY]: JSON.stringify([past]) });
    readRecentSearches(s, TODAY, NOW);
    const stored = JSON.parse(s.getItem(RECENT_SEARCHES_KEY)!);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ destination: "Rome, Italy", checkIn: "", checkOut: "", savedAt: NOW - DAY });
    expect(s.getItem(RECENT_SEARCHES_KEY)).not.toContain("2026-12-01");
  });

  test("lines without dates", () => {
    const r = { ...search({ destination: "Lisbon, Portugal", checkIn: "", checkOut: "", adults: 1, children: 2, infants: 1 }), savedAt: NOW };
    expect(recentSearchLines(r)).toEqual({ place: "Lisbon, Portugal", detail: "1 adult, 2 children, 1 infant" });
  });

  test("lines with dates and rooms", () => {
    const r = { ...search({ destination: "Porto", checkIn: "2027-02-03", checkOut: "2027-02-05", children: 1, rooms: 2 }), savedAt: NOW };
    expect(recentSearchLines(r).detail).toBe("3–5 Feb · 2 adults, 1 child · 2 rooms");
  });
});

describe("shouldWipeRecentSearches", () => {
  test("waits until the consent choice is loaded", () => {
    expect(shouldWipeRecentSearches(null, false)).toBe(false);
    expect(shouldWipeRecentSearches("accepted", false)).toBe(false);
    expect(shouldWipeRecentSearches("declined", false)).toBe(false);
  });

  test("wipes once loaded unless cookies are accepted", () => {
    expect(shouldWipeRecentSearches("declined", true)).toBe(true);
    // No choice yet, or an expired one: the banner shows and nothing is kept.
    expect(shouldWipeRecentSearches(null, true)).toBe(true);
    expect(shouldWipeRecentSearches("accepted", true)).toBe(false);
  });
});

describe("blocked storage", () => {
  const blocked = () => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  };

  test("save, read and clear do nothing instead of throwing", () => {
    const s = { getItem: blocked, setItem: blocked, removeItem: blocked };
    expect(() => saveRecentSearch(s, search(), NOW)).not.toThrow();
    expect(readRecentSearches(s, TODAY, NOW)).toEqual([]);
    expect(() => clearRecentSearches(s)).not.toThrow();
  });

  describe("deviceStorage", () => {
    const g = globalThis as { window?: unknown };
    const original = Object.getOwnPropertyDescriptor(g, "window");
    const setWindow = (w: unknown) => Object.defineProperty(g, "window", { value: w, configurable: true, writable: true });
    const restore = () => {
      if (original) Object.defineProperty(g, "window", original);
      else delete g.window;
    };

    test("is null where there is no window (on the server)", () => {
      setWindow(undefined);
      try {
        expect(deviceStorage()).toBeNull();
      } finally {
        restore();
      }
    });

    test("is null when the browser blocks site data and reading localStorage throws", () => {
      setWindow({
        get localStorage() {
          return blocked();
        },
      });
      try {
        expect(deviceStorage()).toBeNull();
      } finally {
        restore();
      }
    });

    test("is the browser's localStorage otherwise", () => {
      const storage = memoryStorage();
      setWindow({ localStorage: storage });
      try {
        expect(deviceStorage()).toBe(storage);
      } finally {
        restore();
      }
    });
  });
});

describe("withCurrentDates (a search picked from a list read earlier)", () => {
  const kept = (checkIn: string, checkOut: string) => ({ ...search({ checkIn, checkOut }), savedAt: NOW });

  test("drops both dates once the check-in has passed", () => {
    expect(withCurrentDates(kept("2026-12-14", "2026-12-16"), TODAY)).toEqual(kept("", ""));
  });

  test("keeps a check-in today or later", () => {
    const today = kept("2026-12-15", "2026-12-17");
    expect(withCurrentDates(today, TODAY)).toBe(today);
    const later = kept("2027-01-15", "2027-01-17");
    expect(withCurrentDates(later, TODAY)).toBe(later);
  });

  test("leaves an undated search alone", () => {
    const undated = kept("", "");
    expect(withCurrentDates(undated, TODAY)).toBe(undated);
  });

  test("a list read yesterday, picked today", () => {
    const [item] = (() => {
      const s = memoryStorage();
      saveRecentSearch(s, search({ checkIn: "2026-12-15", checkOut: "2026-12-17" }), NOW);
      return readRecentSearches(s, TODAY, NOW);
    })();
    expect(item!.checkIn).toBe("2026-12-15");
    expect(withCurrentDates(item!, "2026-12-16")).toMatchObject({ checkIn: "", checkOut: "", destination: "Rome, Italy" });
  });
});

describe("localToday", () => {
  test("is the local calendar date, zero-padded", () => {
    expect(localToday(new Date(2027, 0, 5, 23, 59))).toBe("2027-01-05");
    expect(localToday(new Date(2026, 11, 15, 0, 0))).toBe("2026-12-15");
  });
});
