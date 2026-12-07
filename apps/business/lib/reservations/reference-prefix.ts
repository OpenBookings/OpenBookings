import { parseBookingReference } from "@openbookings/db/booking-reference";

/**
 * The start of a booking reference as someone types it into ⌘K: `OB-58AF`,
 * `ob 58af27`, `#58af`. At least 4 of its 8 characters, so a few keystrokes
 * find the booking. Null for anything else (a name, say). Same reading as
 * parseBookingReference: hex has no O, I or L, so those are a misread 0 or 1.
 */
export function parseReferencePrefix(raw: string): string | null {
  const full = parseBookingReference(raw);
  if (full) return full;
  const ref = raw
    .trim()
    .toLowerCase()
    .replace(/^#/, "")
    .replace(/[\s-]/g, "")
    .replace(/^ob/, "")
    .replace(/o/g, "0")
    .replace(/[il]/g, "1");
  return /^[0-9a-f]{4,7}$/.test(ref) ? ref : null;
}
