import { describe, expect, it } from "bun:test";
import { detectLanguage, HANDOFF_MESSAGES } from "./handoff-message";

describe("detectLanguage", () => {
  it.each([
    ["Can I still cancel my booking?", "en"],
    ["Ik wil mijn boeking annuleren, kan dat nog?", "nl"],
    ["Kann ich meine Buchung noch stornieren?", "de"],
    ["Je voudrais annuler ma réservation, merci", "fr"],
  ] as const)("%s → %s", (text, lang) => {
    expect(detectLanguage([text])).toBe(lang);
  });

  it("falls back to English when there is nothing to go on", () => {
    expect(detectLanguage(["OB-B7B0-2A1C"])).toBe("en");
    expect(detectLanguage([])).toBe("en");
  });
});

describe("HANDOFF_MESSAGES", () => {
  it("promises no outcome and no reply time, in any language", () => {
    for (const text of Object.values(HANDOFF_MESSAGES)) {
      expect(text).not.toMatch(/\d|refund|terugbetal|erstatt|rembours|minute|hour|uur|stunde|heure/i);
    }
  });
});
