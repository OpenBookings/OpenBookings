import { beforeEach, describe, expect, it } from "bun:test";
import { roleAllows, type Permission } from "@openbookings/authz/permissions";
import { mockModules } from "@/lib/mock-modules";

const captured: unknown[][] = [];
const refundMails: unknown[][] = [];
let lifecycle: unknown = { ok: true, refunds: [] };
const goodwillCalls: unknown[] = [];
const rung: string[] = [];
const earlyCalls: unknown[] = [];
const previewCalls: unknown[] = [];
/** The signed-in member's role at h1; its real grants decide. */
let role = "owner";

await mockModules(import.meta.dir, {
  "next/server": () => ({ after: (task: () => unknown) => void task() }),
  "next/cache": () => ({ revalidatePath: () => {} }),
  "@sentry/nextjs": () => ({ captureException: () => {} }),
  "@openbookings/authz": () => ({
    userCan: async (_session: unknown, _propertyId: string, permission: Permission) => roleAllows(role, permission, true),
    // The booking's hotel (h1) is the session's current one, already stored.
    resolveCurrentProperty: async () => ({
      current: { propertyId: "h1", organizationId: "o1" },
      stored: { activePropertyId: "h1", activeOrganizationId: "o1" },
    }),
    listSwitchableProperties: async () => [],
    setCurrentProperty: async () => null,
  }),
  "@openbookings/db": () => ({ queryOne: async () => ({ hotel_id: "h1" }) }),
  "@openbookings/db/booking-lifecycle": () => ({
    cancelRooms: async () => lifecycle,
    issueGoodwillRefund: async (_deps: unknown, i: unknown) => {
      goodwillCalls.push(i);
      return lifecycle;
    },
    markCheckedIn: async () => lifecycle,
    markNoShow: async () => lifecycle,
    previewRefund: async (i: unknown) => {
      previewCalls.push(i);
      return lifecycle;
    },
    recordEarlyDeparture: async (_deps: unknown, i: unknown) => {
      earlyCalls.push(i);
      return lifecycle;
    },
    retryRefunds: async () => lifecycle,
  }),
  "@openbookings/stripe": () => ({
    findRefundForRow: async () => null,
    isDefiniteRefundFailure: () => false,
    refundPayment: async () => ({}),
  }),
  "@openbookings/mailing/tracking": () => ({
    captureOutcome: async (...args: unknown[]) => {
      captured.push(args);
    },
  }),
  "@/lib/apps/doorbell": () => ({ ringBookingChanged: (id: string) => void rung.push(id) }),
  "@/lib/auth": () => ({ auth: { api: {} }, getServerSession: async () => ({ user: { id: "host-1" }, session: { id: "s1" } }) }),
  "@/lib/mailing/booking-mail": () => ({
    sendCancellation: async () => {},
    sendRefundMail: async (...args: unknown[]) => {
      refundMails.push(args);
    },
  }),
}, ["@/lib/auth"]);

const { hostCancelRooms, hostGoodwillRefund, hostMarkCheckedIn, hostMarkNoShow, hostPreviewEarlyDeparture, hostRecordEarlyDeparture, hostRetryRefunds } = await import("./actions");

beforeEach(() => {
  captured.length = 0;
  refundMails.length = 0;
  goodwillCalls.length = 0;
  rung.length = 0;
  earlyCalls.length = 0;
  previewCalls.length = 0;
  role = "owner";
  lifecycle = { ok: true, refunds: [] };
});

describe("hostMarkCheckedIn outcome event", () => {
  it("captures stay_marked_arrived for the host on success", async () => {
    await hostMarkCheckedIn("b1");
    expect(captured).toEqual([["stay_marked_arrived", { userId: "host-1" }]]);
  });

  it("captures nothing when the lifecycle refuses", async () => {
    lifecycle = { ok: false, error: "not_allowed" };
    await hostMarkCheckedIn("b1");
    expect(captured).toEqual([]);
  });
});

describe("refund mails outside a cancellation", () => {
  const refunds = [{ reservationId: null, amountCents: 2_000, status: "succeeded" }];

  it("mails the guest after an early departure, a goodwill refund and a retry, with what Stripe did", async () => {
    lifecycle = { ok: true, refunds };
    await hostRecordEarlyDeparture("b1", "2031-11-10", "");
    await hostGoodwillRefund("b1", { roomPrice: "20", touristTax: false });
    await hostRetryRefunds("b1");
    await hostMarkNoShow("b1");
    expect(refundMails).toEqual([
      ["b1", "early_departure", refunds],
      ["b1", "goodwill", refunds],
      ["b1", "retry", refunds],
      ["b1", "no_show", refunds],
    ]);
  });

  it("mails nothing after a no-show that refunds nothing", async () => {
    await hostMarkNoShow("b1");
    expect(refundMails).toEqual([]);
  });

  it("mails nothing when the lifecycle refuses", async () => {
    lifecycle = { ok: false, error: "not_allowed" };
    await hostGoodwillRefund("b1", { roomPrice: "20", touristTax: false });
    expect(refundMails).toEqual([]);
  });
});

describe("hostGoodwillRefund amount", () => {
  it("sends the room price in cents, and whether the tourist tax goes back", async () => {
    expect(await hostGoodwillRefund("b1", { roomPrice: "12,50", touristTax: true })).toEqual({ ok: true, refunds: [] });
    expect(goodwillCalls).toEqual([
      { bookingId: "b1", actor: { kind: "host", userId: "host-1" }, roomPriceCents: 1250, touristTax: true },
    ]);
  });

  it("refuses amounts it can't read, before the lifecycle is asked", async () => {
    const bad = [
      { roomPrice: "", touristTax: false },
      { roomPrice: "-1", touristTax: true },
      { roomPrice: "5", touristTax: "70,80" },
      { roomPrice: 12.5, touristTax: false },
      "20",
    ];
    for (const refund of bad) {
      expect(await hostGoodwillRefund("b1", refund as { roomPrice: string; touristTax: boolean })).toEqual({
        ok: false,
        error: "invalid_amount",
      });
    }
    expect(goodwillCalls).toEqual([]);
  });
});

describe("the app doorbell", () => {
  it("rings after a cancellation and after an early departure", async () => {
    lifecycle = { ok: true, refunds: [], cancelled: [{ reservationId: "r1" }] };
    await hostCancelRooms("b1", null);
    await hostRecordEarlyDeparture("b2", "2031-11-10", "");
    expect(rung).toEqual(["b1", "b2"]);
  });

  it("rings nothing when nothing was cancelled or the lifecycle refuses", async () => {
    lifecycle = { ok: true, refunds: [] };
    await hostCancelRooms("b1", null);
    lifecycle = { ok: false, error: "not_allowed" };
    await hostRecordEarlyDeparture("b1", "2031-11-10", "");
    expect(rung).toEqual([]);
  });
});

describe("hostRecordEarlyDeparture room refund", () => {
  const actor = { kind: "host", userId: "host-1" };

  it("refuses any typed amount from staff who can't refund, and lets them record the departure", async () => {
    for (const staff of ["frontdesk", "reservations"]) {
      role = staff;
      earlyCalls.length = 0;
      previewCalls.length = 0;
      for (const typed of ["250,50", "0"]) {
        expect(await hostRecordEarlyDeparture("b1", "2031-11-10", typed)).toEqual({ ok: false, error: "not_found" });
        expect(await hostPreviewEarlyDeparture("b1", "2031-11-10", typed)).toBeNull();
      }
      expect(earlyCalls).toEqual([]);
      expect(previewCalls).toEqual([]);

      expect(await hostRecordEarlyDeparture("b1", "2031-11-10", "")).toEqual({ ok: true, refunds: [] });
      await hostPreviewEarlyDeparture("b1", "2031-11-10");
      expect(earlyCalls).toEqual([{ bookingId: "b1", actor, lastNightStayed: "2031-11-10", roomRefundCents: undefined }]);
      expect(previewCalls).toHaveLength(1);
    }
  });

  it("lets a manager choose the amount", async () => {
    role = "manager";
    await hostRecordEarlyDeparture("b1", "2031-11-10", "250,50");
    expect(earlyCalls).toEqual([{ bookingId: "b1", actor, lastNightStayed: "2031-11-10", roomRefundCents: 25050 }]);
  });

  it('refunds what the host typed, "250,50" as 25050 cents; empty leaves it to the rules', async () => {
    await hostRecordEarlyDeparture("b1", "2031-11-10", "250,50");
    await hostRecordEarlyDeparture("b1", "2031-11-10", "");
    await hostRecordEarlyDeparture("b1", "2031-11-10", "0");
    expect(earlyCalls).toEqual([
      { bookingId: "b1", actor, lastNightStayed: "2031-11-10", roomRefundCents: 25050 },
      { bookingId: "b1", actor, lastNightStayed: "2031-11-10", roomRefundCents: undefined },
      { bookingId: "b1", actor, lastNightStayed: "2031-11-10", roomRefundCents: 0 },
    ]);
  });

  it("refuses an amount it can't read, before the lifecycle is asked", async () => {
    for (const bad of ["abc", "-5", "12.505", 12.5 as unknown as string]) {
      expect(await hostRecordEarlyDeparture("b1", "2031-11-10", bad)).toEqual({ ok: false, error: "invalid_amount" });
    }
    expect(earlyCalls).toEqual([]);
  });
});
