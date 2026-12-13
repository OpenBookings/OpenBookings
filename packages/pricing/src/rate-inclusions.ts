/**
 * Host Agreement Annex B B.4.7 (1.9): a rate may include meals, drinks and
 * access to the property's own facilities, but no transport or other tourist
 * services. Combined with the room, those can make the booking a package
 * under the Package Travel Directive (EU) 2015/2302, art. 3(2): spa
 * treatments, excursions, guided tours, tickets to events, ski passes,
 * equipment and car rental. Meals, drinks and the hotel's own pool, sauna,
 * spa or gym are part of the accommodation (recital 17) and stay allowed.
 *
 * The rate's fixed extras are all allowed. The host's own words can say
 * anything, so they are checked against these words: a match warns the host
 * in the rate editor and puts the rate on the admin console's list to review.
 * A match is a reason to look, not proof: "massage chair in the room" is fine.
 */
export const TOURIST_SERVICE_WORDS = [
  "massage",
  "treatment",
  "facial",
  "manicure",
  "pedicure",
  "excursion",
  "tour",
  "guided",
  "ticket",
  "concert",
  "museum",
  "theatre",
  "theater",
  "ski pass",
  "lift pass",
  "rental",
  "hire",
  "transfer",
  "transport",
  "shuttle",
  "taxi",
  "flight",
  "train",
  "boat trip",
  "wine tasting",
  "golf",
] as const;

const TOURIST_SERVICE_PATTERN = new RegExp(
  `\\b(${TOURIST_SERVICE_WORDS.map((w) => w.replace(/ /g, "\\s+")).join("|")})(?:e?s)?\\b`,
  "gi",
);

/** The tourist-service words in a rate's own description, lower case, each once. */
export function touristServiceWords(text: string | null | undefined): string[] {
  if (!text) return [];
  const found = new Set<string>();
  for (const m of text.matchAll(TOURIST_SERVICE_PATTERN)) found.add(m[1].toLowerCase().replace(/\s+/g, " "));
  return [...found];
}
