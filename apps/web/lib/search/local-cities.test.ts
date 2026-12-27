import { expect, test } from "bun:test";
import { searchLocalCities } from "./local-cities";
import { resolveDestination } from "./resolve-destination";

const names = (query: string) => searchLocalCities(query).map((c) => `${c.city}, ${c.country}`);

test("finds a city as it is typed, the biggest first, with or without accents", () => {
  expect(names("amst")[0]).toBe("Amsterdam, Netherlands");
  expect(names("malaga")[0]).toBe("Málaga, Spain");
  expect(names("Den Haag")[0]).toBe("The Hague, Netherlands");
});

test("the text a pick leaves in the box finds the same city", () => {
  expect(names("Amsterdam, Netherlands")[0]).toBe("Amsterdam, Netherlands");
});

test("nothing for an empty or unknown name, and only EU cities", () => {
  expect(names(" ")).toEqual([]);
  expect(names("xqzzy")).toEqual([]);
  expect(names("London")).not.toContain("London, United Kingdom");
});

test("a destination name resolves to a point", async () => {
  const found = await resolveDestination("Vienna, Austria", {
    search: async (q) => searchLocalCities(q),
    cache: (_key, load) => load(),
  });
  expect(found).toMatchObject({ city: "Vienna", country: "Austria" });
  expect(found!.lat).toBeCloseTo(48.2, 1);
});
