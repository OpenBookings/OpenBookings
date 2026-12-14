import { partyFacts } from './party';
import { roomTitle } from './room-facts';

/**
 * The one-line recap above Pay on a phone. The payment step there hides the
 * summary, but the room, dates and guests have to be in view right before the
 * guest pays (Terms 7.1; the order-button rule of consumer law), next to the
 * total on the button.
 */

const part = (date: Date, options: Intl.DateTimeFormatOptions) =>
  date.toLocaleDateString('en-GB', { timeZone: 'UTC', ...options });

/** "Mon 4 Jan". UTC, like every other checkout date: a `date` column has no zone. */
function shortDate(date: Date): string {
  return `${part(date, { weekday: 'short' })} ${part(date, { day: 'numeric' })} ${part(date, { month: 'short' })}`;
}

/** "Mon 4 Jan – Thu 7 Jan". */
export function stayDates(checkIn: Date, checkOut: Date): string {
  return `${shortDate(checkIn)} – ${shortDate(checkOut)}`;
}

type RecapRoom = { roomName: string; roomType: string | null; adults: number; children: number; infants: number };

/** "Canal View Double, Classic Double": each room once per booking line, in order. */
export function recapRooms(rooms: RecapRoom[]): string {
  return rooms.map((r) => roomTitle(r.roomName, r.roomType)).join(', ');
}

/** "3 adults, 1 child, 2–12": the whole party across rooms. */
export function recapParty(rooms: RecapRoom[]): string {
  const total = rooms.reduce(
    (sum, r) => ({ adults: sum.adults + r.adults, children: sum.children + r.children, infants: sum.infants + r.infants }),
    { adults: 0, children: 0, infants: 0 }
  );
  return partyFacts(total).join(', ');
}
