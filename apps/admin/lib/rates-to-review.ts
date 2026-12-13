import type { Queryable } from "@openbookings/db";
import { touristServiceWords } from "@openbookings/pricing";

/**
 * Host Agreement Annex B B.4.7 (1.9): a rate may include meals, drinks and
 * the hotel's own facilities, but no transport or other tourist services,
 * which could make the booking a package holiday. The fixed extras are all
 * allowed; the host's own words (`rate_plans.other_inclusion`) can say
 * anything, so staff look at every active rate whose words match.
 *
 * Worked out on read, from the same word list the rate editor warns with: no
 * table to keep in step, and a change to the list shows here at once. A
 * match is a reason to look, not proof ("massage chair in the room" is fine).
 */

export type RateToReview = {
  ratePlanId: string;
  propertyId: string;
  propertyName: string;
  roomName: string;
  rateName: string;
  text: string;
  words: string[];
};

export type InclusionRow = {
  rate_plan_id: string;
  property_id: string;
  property_name: string;
  room_name: string;
  rate_name: string;
  other_inclusion: string;
};

/** The rows whose words match, with the words. */
export function ratesToReview(rows: InclusionRow[]): RateToReview[] {
  return rows.flatMap((r) => {
    const words = touristServiceWords(r.other_inclusion);
    if (words.length === 0) return [];
    return [
      {
        ratePlanId: r.rate_plan_id,
        propertyId: r.property_id,
        propertyName: r.property_name,
        roomName: r.room_name,
        rateName: r.rate_name,
        text: r.other_inclusion,
        words,
      },
    ];
  });
}

/** Active rates on rooms that still exist, with words of their own. */
export async function loadRatesToReview(db: Queryable, limit = 5000): Promise<RateToReview[]> {
  const { rows } = await db.query(
    `SELECT rp.id AS rate_plan_id, p.id AS property_id, p.name AS property_name,
            r.name AS room_name, rp.name AS rate_name, rp.other_inclusion
       FROM rate_plans rp
       JOIN rooms r      ON r.id = rp.room_id
       JOIN properties p ON p.id = r.property_id
      WHERE rp.is_active AND rp.archived_at IS NULL AND r.archived_at IS NULL
        AND btrim(COALESCE(rp.other_inclusion, '')) <> ''
      ORDER BY p.name, r.name, rp.name
      LIMIT $1`,
    [limit],
  );
  return ratesToReview(rows as InclusionRow[]);
}
