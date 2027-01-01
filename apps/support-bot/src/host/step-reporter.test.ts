import { expect, test } from "bun:test";
import { royStep, type RoyStep } from "@openbookings/support/roy-step";
import { stepReporter } from "./step-reporter";

test("one call at a time: a step that is over by then is skipped, and a repeat or a failure stops nothing", async () => {
  const sent: (RoyStep | null)[] = [];
  const show = stepReporter(7, async (id, attributes) => {
    expect(id).toBe(7);
    sent.push(royStep(attributes));
    await Bun.sleep(1);
    if (sent.length === 2) throw new Error("Chatwoot is down");
  });
  await show("read");
  await show("read");
  void show("booking");
  void show("payment");
  await show("write");
  await show("check");
  expect(sent).toEqual(["read", "booking", "write", "check"]);
});

test("only a known step is one", () => {
  expect(royStep({ roy_step: "**Paid**" })).toBeNull();
  expect(royStep(null)).toBeNull();
});
