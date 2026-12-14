import { describe, expect, test } from "bun:test";
import type { PolicyStep } from "@openbookings/pricing";
import { holdLabel, nonRefundableConsent, payAtPropertyLine, payReassurance } from "./reassurance";

const MIN = 60_000;
const format = () => "14:30";

describe("holdLabel", () => {
  test("10 minutes left: the clock time, not urgent", () => {
    expect(holdLabel(10 * MIN, 0, format)).toEqual({ text: "Held until 14:30", urgent: false });
  });
  test("121 s left: still the clock time", () => {
    expect(holdLabel(121_000, 0, format)).toEqual({ text: "Held until 14:30", urgent: false });
  });
  test("exactly 120 s left is already urgent", () => {
    expect(holdLabel(120_000, 0, format)).toEqual({ text: "2 min left", urgent: true });
  });
  test("119 s left: 2 min, urgent", () => {
    expect(holdLabel(119_000, 0, format)).toEqual({ text: "2 min left", urgent: true });
  });
  test("0 s left: at least 1 min", () => {
    expect(holdLabel(0, 0, format)).toEqual({ text: "1 min left", urgent: true });
  });
});

const free = (until: string, deadlineLabel: string): PolicyStep => ({
  kind: "free",
  title: `Free until ${deadlineLabel}`,
  detail: "",
  until,
  deadlineLabel,
});
const after: PolicyStep = { kind: "after", title: "After that", detail: "" };
const nonRefundable: PolicyStep = { kind: "non_refundable", title: "Non-refundable", detail: "" };

describe("payReassurance", () => {
  test("all free: the earliest deadline", () => {
    expect(
      payReassurance([
        [free("2026-12-10T13:00:00.000Z", "Thu 10 Dec, 14:00"), after],
        [free("2026-12-08T13:00:00.000Z", "Tue 8 Dec, 14:00"), after],
      ]),
    ).toEqual({ tone: "free", text: "Free cancellation until Tue 8 Dec, 14:00" });
  });
  test("all non-refundable", () => {
    expect(payReassurance([[nonRefundable], [nonRefundable]])).toEqual({
      tone: "neutral",
      text: "Non-refundable",
    });
  });
  const noFree = "No free cancellation";
  test("one room past its deadline: no free cancellation", () => {
    expect(payReassurance([[after]])).toEqual({ tone: "neutral", text: noFree });
  });
  test("past-deadline room plus a non-refundable room", () => {
    expect(payReassurance([[after], [nonRefundable]])).toEqual({ tone: "neutral", text: noFree });
  });
  test("one free room plus one past-deadline room differ", () => {
    expect(payReassurance([[free("2026-12-10T13:00:00.000Z", "Thu 10 Dec, 14:00"), after], [after]])).toEqual({
      tone: "neutral",
      text: "Cancellation terms differ per room",
    });
  });
  test("mixed", () => {
    expect(payReassurance([[free("2026-12-10T13:00:00.000Z", "Thu 10 Dec, 14:00"), after], [nonRefundable]])).toEqual({
      tone: "neutral",
      text: "Cancellation terms differ per room",
    });
  });
});

describe("payAtPropertyLine", () => {
  const room = (payAtPropertyCents: number, cots: number, extraBeds: number) => ({ payAtPropertyCents, cots, extraBeds });
  test("nothing paid there", () => {
    expect(payAtPropertyLine([room(0, 0, 0)])).toBeNull();
  });
  test("one extra bed", () => {
    expect(payAtPropertyLine([room(7500, 0, 1)])).toBe("+ €75.00 at the property for the extra bed");
  });
  test("sums across rooms, plural", () => {
    expect(payAtPropertyLine([room(7500, 0, 1), room(6000, 0, 1)])).toBe("+ €135.00 at the property for the extra beds");
  });
  test("cot and extra bed", () => {
    expect(payAtPropertyLine([room(9000, 1, 1)])).toBe("+ €90.00 at the property for the cot and extra bed");
  });
  test("cents are kept", () => {
    expect(payAtPropertyLine([room(1550, 1, 0)])).toBe("+ €15.50 at the property for the cot");
  });
});

describe("nonRefundableConsent", () => {
  const terms = (steps: PolicyStep[], ...roomNames: string[]) => ({ steps, roomNames });
  test("one room", () => {
    expect(nonRefundableConsent([terms([nonRefundable], "Garden Single")], 1)).toBe("I understand this rate is non-refundable.");
  });
  test("every room", () => {
    expect(nonRefundableConsent([terms([nonRefundable], "Garden Single", "Attic")], 2)).toBe(
      "I understand these rates are non-refundable.",
    );
  });
  test("names the one room among others", () => {
    expect(nonRefundableConsent([terms([after], "Canal View Double"), terms([nonRefundable], "Garden Single")], 2)).toBe(
      "I understand the Garden Single rate is non-refundable.",
    );
  });
  test("the same room twice is named once", () => {
    expect(
      nonRefundableConsent([terms([after], "Canal View Double"), terms([nonRefundable], "Garden Single", "Garden Single")], 3),
    ).toBe("I understand the Garden Single rates are non-refundable.");
  });
  test("two rooms are listed", () => {
    expect(nonRefundableConsent([terms([after], "Suite"), terms([nonRefundable], "Garden Single", "Attic")], 3)).toBe(
      "I understand the Garden Single and Attic rates are non-refundable.",
    );
  });
});
