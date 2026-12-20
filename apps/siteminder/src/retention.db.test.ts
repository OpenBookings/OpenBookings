import { describe, expect, it } from "bun:test";
import { APP_GUEST_NAME_RETENTION_DAYS, type AppBooking } from "@openbookings/apps-contract";
import type { CoreClient } from "./core-client";
import type { Queryable } from "./db/migrate";
import { removeInstallation, upsertInstallation } from "./installations";
import { upsertFromFeed } from "./outbox-store";
import { forgetPastGuests } from "./retention";
import { skipDbTests, withTestDb } from "./testing/db-harness";
import { tick } from "./tick";

const reg = {
  installationId: "7a1d4c20-3f5b-4a86-9c1e-5d0b7e2f9a11",
  propertyCode: "SM-KEEP-2031",
  propertyName: "Hotel Keep",
  apiKey: "key-keep",
  coreBaseUrl: "https://core.example",
};
const ID = "7b2e5d31-4a6c-4b97-8d2f-6e1c8f3a0b22";
const CHECK_OUT = "2031-05-03";
const daysAfterCheckOut = (days: number) => new Date(Date.parse(`${CHECK_OUT}T12:00:00Z`) + days * 86_400_000);
const GONE = daysAfterCheckOut(APP_GUEST_NAME_RETENTION_DAYS + 1);

const booking = (version = 1): AppBooking => ({
  bookingId: ID,
  reference: "OB-B7B0-2A1C",
  version,
  cancelled: false,
  createdAt: "2031-03-01T10:00:00Z",
  modifiedAt: "2031-03-01T10:00:00Z",
  checkIn: "2031-05-01",
  checkOut: CHECK_OUT,
  booker: { givenName: "Ada", surname: "Lovelace" },
  rooms: [],
  roomsTotalCents: 18650,
  touristTaxCents: 0,
  commissionCents: 840,
});

async function stored(db: Queryable, status: string): Promise<void> {
  await upsertInstallation(db, reg);
  await upsertFromFeed(db, { id: reg.installationId } as never, booking(), daysAfterCheckOut(-30));
  await db.query(`UPDATE siteminder.outbox SET status = $2 WHERE booking_id = $1`, [ID, status]);
}
const row = async (db: Queryable) =>
  (await db.query<{ status: string; unique_id: string; latest: AppBooking }>(
    `SELECT status, unique_id, latest FROM siteminder.outbox WHERE booking_id = $1`, [ID])).rows[0];

describe.skipIf(skipDbTests)("guest names in the outbox (rolled back)", () => {
  it.each(["delivered", "needs_attention", "not_sent"])("removes only the name of a %s booking", async (status) => {
    await withTestDb(async (db) => {
      await stored(db, status);
      expect(await forgetPastGuests(db, GONE)).toBe(1);
      // The rest stays: it is what stops a booking from being sent twice.
      expect(await row(db)).toEqual({
        status, unique_id: "OBB7B02A1C", latest: { ...booking(), booker: { givenName: "", surname: "" } },
      });
      expect(await forgetPastGuests(db, GONE)).toBe(0);
    });
  });

  it("keeps the name through the whole period", async () => {
    await withTestDb(async (db) => {
      await stored(db, "delivered");
      expect(await forgetPastGuests(db, daysAfterCheckOut(APP_GUEST_NAME_RETENTION_DAYS))).toBe(0);
      expect((await row(db))?.latest.booker.surname).toBe("Lovelace");
    });
  });

  it.each(["waiting", "retrying", "sending"])("leaves a %s booking whole while the hotel is connected", async (status) => {
    await withTestDb(async (db) => {
      await stored(db, status);
      expect(await forgetPastGuests(db, GONE)).toBe(0);
      expect((await row(db))?.latest.booker.surname).toBe("Lovelace");
    });
  });

  it.each(["waiting", "retrying", "sending"])("deletes a %s booking once the hotel has disconnected", async (status) => {
    await withTestDb(async (db) => {
      await stored(db, status);
      await removeInstallation(db, reg.installationId);
      expect(await forgetPastGuests(db, GONE)).toBe(1);
      expect(await row(db)).toBeUndefined();
    });
  });

  it("removes the name again after a late change brought it back", async () => {
    await withTestDb(async (db) => {
      await stored(db, "delivered");
      await forgetPastGuests(db, GONE);
      await upsertFromFeed(db, { id: reg.installationId } as never, booking(2), GONE);
      expect((await row(db))?.latest.booker.surname).toBe("Lovelace");
      await db.query(`UPDATE siteminder.outbox SET status = 'delivered' WHERE booking_id = $1`, [ID]);
      expect(await forgetPastGuests(db, GONE)).toBe(1);
      expect((await row(db))?.latest.booker.surname).toBe("");
    });
  });

  it("runs on the scheduled tick, also when no hotel is connected any more", async () => {
    await withTestDb(async (db) => {
      await stored(db, "delivered");
      await removeInstallation(db, reg.installationId);
      await tick({ db, client: () => ({}) as CoreClient, now: () => GONE, sleep: async () => {} });
      expect((await row(db))?.latest.booker.surname).toBe("");
    });
  });
});
