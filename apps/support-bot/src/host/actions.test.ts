import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { HOST_BUTTONS, hostButtons } from "./actions";
import type { HostBooking } from "./queries";

const booking = (over: Partial<HostBooking> = {}) =>
  ({
    status: "confirmed",
    check_in_date: "2026-12-14",
    check_out_date: "2026-12-18",
    total_cents: 125080,
    refunded_cents: 0,
    unsettled_refunds: 0,
    timezone: "Europe/Rome",
    departed_early_on: null,
    check_in_time: "15:00",
    check_out_time: "11:00",
    check_in_until: null,
    rooms: [{ check_in_at: "2026-12-14T14:00:00Z" }],
    ...over,
  }) as HostBooking;

const names = (b: HostBooking, now: Date) => hostButtons(b, now).map((x) => x.button);

describe("hostButtons", () => {
  it("offers recording an early departure during the stay and after it", () => {
    expect(names(booking(), new Date("2026-12-16T12:00:00Z"))).toContain("Guest left early");
    expect(names(booking(), new Date("2026-12-27T12:00:00Z"))).toEqual(["Guest left early", "Refund booking"]);
  });

  it("doesn't offer it twice, nor a refund when nothing is left to refund", () => {
    const during = new Date("2026-12-16T12:00:00Z");
    expect(names(booking({ departed_early_on: "2026-12-16" }), during)).not.toContain("Guest left early");
    expect(names(booking({ refunded_cents: 125080 }), during)).not.toContain("Refund booking");
  });

  it("says a refund before check-in time cancels the booking, and other reasons go to support", () => {
    const refund = (now: string) => hostButtons(booking(), new Date(now)).find((x) => x.button === "Refund booking")!.does;
    expect(refund("2026-12-14T13:59:00Z")).toContain("cancels the booking");
    expect(refund("2026-12-14T13:59:00Z")).toContain("support");
    expect(refund("2026-12-14T14:00:00Z")).toBe(HOST_BUTTONS.goodwill_refund.does);
  });

  it("offers to retry a refund that didn't go through", () => {
    const after = new Date("2026-12-27T12:00:00Z");
    expect(names(booking({ unsettled_refunds: 1 }), after)).toEqual(["Guest left early", "Refund booking", "Retry refund"]);
  });

  it("has nothing for a booking that is still pending", () => {
    expect(names(booking({ status: "pending", rooms: [{ check_in_at: null }] as never }), new Date())).toEqual([]);
  });

  it("has nothing for a booking whose rules this release doesn't know", () => {
    const rooms = [{ check_in_at: "2026-12-14T14:00:00Z", policy_version: "annex-b-2099-rev9" }] as never;
    expect(names(booking({ rooms }), new Date("2026-12-16T12:00:00Z"))).toEqual([]);
  });

  it("uses the names on the buttons", () => {
    const page = readFileSync(`${import.meta.dir}/../../../business/components/dashboard/host-booking-actions.tsx`, "utf8");
    for (const { button } of Object.values(HOST_BUTTONS)) expect(page).toContain(`"${button}"`);
  });
});
