import { describe, expect, test } from "bun:test";
import {
  isDated,
  isSearchable,
  readSearch,
  searchApiQuery,
  searchBlocker,
  searchFailure,
  searchHref,
  searchingLabel,
  stayQuery,
  type SearchCriteria,
} from "./search-request";

const rome: SearchCriteria = {
  destination: "Rome", checkIn: "2027-01-15", checkOut: "2027-01-17",
  adults: 2, children: 0, infants: 0, rooms: 1, lat: null, lon: null,
};

describe("readSearch", () => {
  test("reads a full search from the URL", () =>
    expect(
      readSearch(new URLSearchParams("destination=Rome&arrival=2027-01-15&departure=2027-01-17&adults=3&children=1&infants=1&rooms=2&lat=41.9&lon=12.5")),
    ).toEqual({ ...rome, adults: 3, children: 1, infants: 1, rooms: 2, lat: "41.9", lon: "12.5" }));
  test("an empty URL is two adults in one room, nowhere yet", () =>
    expect(readSearch(new URLSearchParams())).toEqual({ ...rome, destination: "", checkIn: "", checkOut: "" }));
  test("a garbled count falls back to the default instead of NaN", () =>
    expect(readSearch(new URLSearchParams("adults=abc&children=x&infants=1.5&rooms=two"))).toMatchObject({
      adults: 2, children: 0, infants: 0, rooms: 1,
    }));
  test("counts are clamped to what the guest picker allows", () => {
    expect(readSearch(new URLSearchParams("rooms=0")).rooms).toBe(1);
    expect(readSearch(new URLSearchParams("children=-3")).children).toBe(0);
    expect(readSearch(new URLSearchParams("adults=0")).adults).toBe(1);
    // Never more rooms than adults.
    expect(readSearch(new URLSearchParams("adults=2&rooms=5")).rooms).toBe(2);
  });
});

describe("isSearchable", () => {
  test("needs a place, and no dates", () => {
    expect(isSearchable(rome)).toBe(true);
    expect(isSearchable({ ...rome, destination: " " })).toBe(false);
    expect(isSearchable({ ...rome, checkIn: "", checkOut: "" })).toBe(true);
  });
  test("coordinates are a place too", () =>
    expect(isSearchable({ ...rome, destination: "", lat: "41.9", lon: "12.5" })).toBe(true));
});

describe("isDated", () => {
  test("needs both dates", () => {
    expect(isDated(rome)).toBe(true);
    expect(isDated({ ...rome, checkOut: "" })).toBe(false);
    expect(isDated({ ...rome, checkIn: "" })).toBe(false);
  });
});

describe("searchBlocker", () => {
  test("a destination is required, and wins over dates", () => {
    const msg = "Enter a destination to start searching.";
    expect(searchBlocker({ ...rome, destination: " " })).toEqual({ field: "destination", message: msg });
    expect(searchBlocker({ ...rome, destination: "", checkOut: "" })).toEqual({ field: "destination", message: msg });
  });
  test("half a date range is refused", () => {
    expect(searchBlocker({ ...rome, checkOut: "" })).toEqual({ field: "dates", message: "Choose a check-out date." });
    expect(searchBlocker({ ...rome, checkIn: "" })).toEqual({ field: "dates", message: "Choose a check-in date." });
  });
  test("a destination alone, or with both dates, is fine", () => {
    expect(searchBlocker({ ...rome, checkIn: "", checkOut: "" })).toBeNull();
    expect(searchBlocker(rome)).toBeNull();
    expect(searchBlocker({ ...rome, destination: "", lat: "41.9", lon: "12.5" })).toBeNull();
  });
});

describe("searchHref", () => {
  test("survives the trip through the URL", () => {
    for (const search of [rome, { ...rome, children: 2, infants: 1, rooms: 2, lat: "41.9", lon: "12.5" }]) {
      expect(readSearch(new URL(searchHref(search), "https://x.test").searchParams)).toEqual(search);
    }
  });
});

describe("queries", () => {
  test("the API gets the stay and the name, and coordinates only as a pair", () => {
    expect(searchApiQuery(rome)).toBe("checkin=2027-01-15&checkout=2027-01-17&adults=2&children=0&infants=0&rooms=1&destination=Rome");
    expect(searchApiQuery({ ...rome, lat: "41.9" })).not.toContain("lat");
    expect(searchApiQuery({ ...rome, lat: "41.9", lon: "12.5" })).toContain("lat=41.9&lon=12.5");
  });
  test("the API gets no dates unless there are two", () => {
    const q = searchApiQuery({ ...rome, checkOut: "" });
    expect(q).not.toContain("checkin");
    expect(q).not.toContain("checkout");
  });
  test("hotel links carry the searched stay", () => {
    expect(stayQuery(rome)).toBe("?checkin=2027-01-15&checkout=2027-01-17&adults=2&children=0&rooms=1");
    expect(stayQuery({ ...rome, infants: 1 })).toContain("infants=1");
    expect(stayQuery({ ...rome, checkIn: "" })).toBe("");
  });
});

describe("searchingLabel", () => {
  test("names the place, dates and guests", () =>
    expect(searchingLabel(rome)).toBe("Searching Rome, 15–17 Jan, 2 adults…"));
  test("names everyone and the rooms when there are more", () =>
    expect(searchingLabel({ ...rome, adults: 1, children: 1, infants: 2, rooms: 2 })).toBe(
      "Searching Rome, 15–17 Jan, 1 adult, 1 child, 2 infants, 2 rooms…",
    ));
  test("leaves out what a hand-typed URL got wrong", () =>
    expect(searchingLabel({ ...rome, destination: "", checkIn: "soon", adults: NaN })).toBe("Searching…"));
  test("leaves out impossible dates instead of throwing", () =>
    expect(searchingLabel({ ...rome, checkIn: "2027-13-01", checkOut: "2027-13-03" })).toBe(
      "Searching Rome, 2 adults…",
    ));
});

describe("searchFailure", () => {
  test("a search the server refuses says why, without a pointless retry", () =>
    expect(searchFailure(400, { errors: ["We couldn't find that destination. Try a city name."] })).toEqual({
      message: "We couldn't find that destination. Try a city name.",
      canRetry: false,
    }));
  test("anything else can be tried again", () => {
    const down = { message: "Search is unavailable right now", canRetry: true };
    expect(searchFailure(500, { error: "Search is unavailable right now" })).toEqual(down);
    expect(searchFailure(502, null)).toEqual(down);
    expect(searchFailure(null, null)).toEqual(down);
  });
});
