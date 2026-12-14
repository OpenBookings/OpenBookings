/**
 * How a room is named and described in checkout's summary.
 *
 * Hosts type the room's name themselves and often put its type in it already
 * ("Canal View Double"), and some bed types carry the word already ("Sofa
 * bed"), so neither is added twice.
 */

/** The room's name, with its type after it when the name doesn't already say it. */
export function roomTitle(roomName: string, roomType: string | null): string {
  if (!roomType) return roomName;
  return roomName.toLowerCase().includes(roomType.trim().toLowerCase()) ? roomName : `${roomName} ${roomType}`;
}

/** "King bed", "Sofa bed"; null without a bed type. */
export function bedFact(bedType: string | null): string | null {
  if (!bedType) return null;
  return /\bbeds?$/i.test(bedType.trim()) ? bedType.trim() : `${bedType.trim()} bed`;
}
