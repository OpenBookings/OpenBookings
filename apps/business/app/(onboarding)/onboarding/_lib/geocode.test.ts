import { describe, expect, it } from "bun:test";
import { parseGeocodeFeature } from "./geocode";

const feature = (context: Array<{ id: string; text: string }>, extra: Record<string, unknown> = {}) => ({
  id: "road.1",
  place_name: "Herengracht, 1016 AV Amsterdam, Netherlands",
  center: [4.888, 52.373],
  text: "Herengracht",
  context,
  ...extra,
});

describe("parseGeocodeFeature", () => {
  it("takes the city from the municipality, not the district listed before it", () => {
    const s = parseGeocodeFeature(
      feature([
        { id: "postal_code.1", text: "1016 AV" },
        { id: "place.2", text: "Centrum" },
        { id: "municipal_district.3", text: "Centrum" },
        { id: "municipality.4", text: "Amsterdam" },
        { id: "country.5", text: "Netherlands" },
      ]),
    );
    expect(s.city).toBe("Amsterdam");
    expect(s.postalCode).toBe("1016 AV");
    expect(s.country).toBe("Netherlands");
  });

  it("falls back to place, then locality, when there is no municipality", () => {
    expect(parseGeocodeFeature(feature([{ id: "locality.1", text: "Loc" }, { id: "place.2", text: "Town" }])).city).toBe("Town");
    expect(parseGeocodeFeature(feature([{ id: "locality.1", text: "Loc" }])).city).toBe("Loc");
  });

  it("keeps the house number when the geocoder matched one", () => {
    expect(parseGeocodeFeature(feature([], { address: "214" })).street).toBe("Herengracht 214");
    expect(parseGeocodeFeature(feature([])).street).toBe("Herengracht");
  });
});
