import { describe, expect, test } from "bun:test";
import { EU_COUNTRY_CODES } from "@openbookings/billing/vat";
import { EU_TIMEZONES } from "@/app/(dashboard)/dashboard/listings/property/_lib/timezones";
import { EU_COUNTRY_TIMEZONE, propertyTimezone } from "./property-timezone";

describe("propertyTimezone", () => {
  test("every EU country has its own zone, and the editor offers it", () => {
    for (const code of EU_COUNTRY_CODES) {
      const iso = code === "EL" ? "GR" : code;
      const zone = EU_COUNTRY_TIMEZONE[iso];
      expect(zone, iso).toBeDefined();
      expect(EU_TIMEZONES.has(zone!), `${iso} → ${zone}`).toBe(true);
    }
    expect(Object.keys(EU_COUNTRY_TIMEZONE)).toHaveLength(27);
  });

  test("an Eastern European hotel is not given Amsterdam's time", () => {
    expect(propertyTimezone("GR")).toBe("Europe/Athens");
    expect(propertyTimezone("FI", [24.94, 60.17])).toBe("Europe/Helsinki");
    expect(propertyTimezone("RO")).toBe("Europe/Bucharest");
    expect(propertyTimezone("CY")).toBe("Asia/Nicosia");
    expect(propertyTimezone("el")).toBe("Europe/Athens");
  });

  test("islands an hour behind the mainland follow the pin", () => {
    expect(propertyTimezone("ES", [-15.43, 28.12])).toBe("Atlantic/Canary"); // Las Palmas
    expect(propertyTimezone("ES", [-16.25, 28.46])).toBe("Atlantic/Canary"); // Santa Cruz de Tenerife
    expect(propertyTimezone("ES", [-8.54, 42.88])).toBe("Europe/Madrid"); // Santiago de Compostela
    expect(propertyTimezone("ES", [2.65, 39.57])).toBe("Europe/Madrid"); // Palma
    expect(propertyTimezone("PT", [-25.67, 37.74])).toBe("Atlantic/Azores"); // Ponta Delgada
    expect(propertyTimezone("PT", [-16.91, 32.65])).toBe("Atlantic/Madeira"); // Funchal
    expect(propertyTimezone("PT", [-8.61, 41.15])).toBe("Europe/Lisbon"); // Porto
  });

  test("without a pin the mainland zone is used", () => {
    expect(propertyTimezone("ES", null)).toBe("Europe/Madrid");
    expect(propertyTimezone("PT")).toBe("Europe/Lisbon");
  });
});
