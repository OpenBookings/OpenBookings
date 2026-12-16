import { describe, expect, mock, test } from "bun:test";
import { CONNECTION_ERROR, runAction, withConnectionFallback } from "./run-action";

const noRethrow = () => {};

describe("runAction", () => {
  test("passes the action's value through", async () => {
    const outcome = await runAction(async () => ({ saved: true }), { rethrow: noRethrow });
    expect(outcome).toEqual({ ok: true, value: { saved: true } });
  });

  test("turns a thrown request into a connection error", async () => {
    const outcome = await runAction(
      async () => {
        throw new TypeError("Failed to fetch");
      },
      { rethrow: noRethrow },
    );
    expect(outcome).toEqual({ ok: false, error: "connection", message: CONNECTION_ERROR });
  });

  test("runs onSettled on success and on failure", async () => {
    const settled = mock(() => {});
    await runAction(async () => 1, { onSettled: settled, rethrow: noRethrow });
    await runAction(
      async () => {
        throw new Error("down");
      },
      { onSettled: settled, rethrow: noRethrow },
    );
    expect(settled).toHaveBeenCalledTimes(2);
  });

  test("lets Next's control-flow errors through", async () => {
    const redirect = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/x;307;" });
    const rethrow = (error: unknown) => {
      if (error === redirect) throw error;
    };
    await expect(
      runAction(
        async () => {
          throw redirect;
        },
        { rethrow },
      ),
    ).rejects.toBe(redirect);
  });
});

describe("withConnectionFallback", () => {
  type State = { values: { name: string }; error: string | null };

  test("returns the action's state when it answers", async () => {
    const action = withConnectionFallback<State, string>(
      async (_prev, name) => ({ values: { name }, error: null }),
      (prev) => prev,
      noRethrow,
    );
    expect(await action({ values: { name: "" }, error: null }, "Ada")).toEqual({
      values: { name: "Ada" },
      error: null,
    });
  });

  test("keeps the submitted values and reports the connection error when it throws", async () => {
    const action = withConnectionFallback<State, string>(
      async () => {
        throw new TypeError("Failed to fetch");
      },
      (prev, name, message) => ({ ...prev, values: { name }, error: message }),
      noRethrow,
    );
    expect(await action({ values: { name: "" }, error: null }, "Ada")).toEqual({
      values: { name: "Ada" },
      error: CONNECTION_ERROR,
    });
  });
});
