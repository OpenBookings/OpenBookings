import { APP_GUEST_NAME_RETENTION_DAYS } from "@openbookings/apps-contract";
import type { Queryable } from "./db/migrate";

/**
 * Remove guests' names from bookings whose check-out was more than APP_GUEST_NAME_RETENTION_DAYS ago; returns
 * how many bookings changed. The Privacy Policy promises this.
 *
 * The row itself stays: its ids and acknowledged version stop a later change from going out as a new booking.
 * That change brings the name back with it, and the next run removes it again once it was dealt with.
 *
 * A booking still on its way out is left alone while the hotel is connected, since it must go out with its name
 * (retries end within RETRY_WINDOW_SECONDS). After a disconnect nothing is sent any more, so it is deleted.
 */
export async function forgetPastGuests(db: Queryable, now: Date): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `WITH past AS (
       SELECT o.installation_id, o.booking_id, o.status IN ('waiting', 'retrying', 'sending') AS unsent, i.status = 'active' AS connected
         FROM siteminder.outbox o
         JOIN siteminder.installations i ON i.id = o.installation_id
        WHERE (o.latest->>'checkOut')::date < ($1::timestamptz AT TIME ZONE 'UTC')::date - $2::int
     ),
     emptied AS (
       UPDATE siteminder.outbox o
          SET latest = jsonb_set(o.latest, '{booker}', '{"givenName": "", "surname": ""}')
         FROM past p
        WHERE o.installation_id = p.installation_id AND o.booking_id = p.booking_id AND NOT p.unsent
          AND o.status NOT IN ('waiting', 'retrying', 'sending')
          AND o.latest->'booker' <> '{"givenName": "", "surname": ""}'
       RETURNING 1
     ),
     deleted AS (
       DELETE FROM siteminder.outbox o
        USING past p
        WHERE o.installation_id = p.installation_id AND o.booking_id = p.booking_id AND p.unsent AND NOT p.connected
       RETURNING 1
     )
     SELECT ((SELECT count(*) FROM emptied) + (SELECT count(*) FROM deleted))::int AS n`,
    [now.toISOString(), APP_GUEST_NAME_RETENTION_DAYS],
  );
  return rows[0]?.n ?? 0;
}
