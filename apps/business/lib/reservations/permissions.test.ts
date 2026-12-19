import { describe, expect, test } from "bun:test";
import type { BookingAction } from "@openbookings/pricing";
import { actionsForViewer, viewerCanChooseRoomRefund, viewerCanRetryRefunds } from "./permissions";

const ALL: BookingAction[] = ["cancel", "mark_checked_in", "mark_no_show", "record_early_departure", "goodwill_refund"];

describe("actionsForViewer", () => {
  test("owner and general manager get every action, refunds included", () => {
    expect(actionsForViewer(ALL, { role: "owner", hasPropertyAccess: false })).toEqual(ALL);
    expect(actionsForViewer(ALL, { role: "admin", hasPropertyAccess: false })).toEqual(ALL);
  });

  test("a manager can cancel and give goodwill refunds", () => {
    expect(actionsForViewer(ALL, { role: "manager", hasPropertyAccess: true })).toEqual([
      "cancel",
      "mark_checked_in",
      "mark_no_show",
      "record_early_departure",
      "goodwill_refund",
    ]);
  });

  test("front desk works the stay but cannot cancel or refund", () => {
    expect(actionsForViewer(ALL, { role: "frontdesk", hasPropertyAccess: true })).toEqual([
      "mark_checked_in",
      "mark_no_show",
      "record_early_departure",
    ]);
  });

  test("only roles that may refund choose the room refund when a guest leaves early", () => {
    const may = (role: string) => viewerCanChooseRoomRefund({ role, hasPropertyAccess: true });
    expect(["owner", "admin", "manager"].map(may)).toEqual([true, true, true]);
    expect(["reservations", "frontdesk", "finance"].map(may)).toEqual([false, false, false]);
    expect(viewerCanChooseRoomRefund({ role: "manager", hasPropertyAccess: false })).toBe(false);
  });

  test("back office only looks", () => {
    expect(actionsForViewer(ALL, { role: "finance", hasPropertyAccess: false })).toEqual([]);
    expect(viewerCanRetryRefunds({ role: "finance", hasPropertyAccess: false })).toBe(false);
  });

  test("a scoped role without its property row gets nothing", () => {
    expect(actionsForViewer(ALL, { role: "reservations", hasPropertyAccess: false })).toEqual([]);
  });

  test("never adds an action the booking's state did not allow", () => {
    expect(actionsForViewer(["cancel"], { role: "owner", hasPropertyAccess: true })).toEqual(["cancel"]);
  });
});
