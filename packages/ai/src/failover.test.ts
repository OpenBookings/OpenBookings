import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { APICallError, RetryError } from "ai";
import { Cooldowns, isFailoverError, tryOrder, withFailover } from "./failover";

const apiError = (statusCode?: number) =>
  new APICallError({ message: "provider said no", url: "https://x", requestBodyValues: {}, statusCode });

const models = [{ ref: "a:1" }, { ref: "b:1" }, { ref: "c:1" }];

let warn: ReturnType<typeof spyOn>;
let error: ReturnType<typeof spyOn>;
beforeEach(() => {
  warn = spyOn(console, "warn").mockImplementation(() => {});
  error = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
  error.mockRestore();
});

describe("isFailoverError", () => {
  test("429, 5xx, 408, 401, 403 and no response fail over", () => {
    for (const status of [429, 500, 502, 503, 408, 401, 403, undefined]) {
      expect(isFailoverError(apiError(status))).toBe(true);
    }
  });

  test("other 4xx would fail on the next model too, so they don't", () => {
    for (const status of [400, 404, 413, 422]) expect(isFailoverError(apiError(status))).toBe(false);
  });

  test("timeouts and dropped connections fail over", () => {
    expect(isFailoverError(new DOMException("timed out", "TimeoutError"))).toBe(true);
    expect(isFailoverError(new DOMException("aborted", "AbortError"))).toBe(true);
    expect(isFailoverError(new TypeError("fetch failed"))).toBe(true);
  });

  test("a retry error is judged by its last attempt", () => {
    const retry = (last: unknown) => new RetryError({ message: "gave up", reason: "maxRetriesExceeded", errors: [last] });
    expect(isFailoverError(retry(apiError(503)))).toBe(true);
    expect(isFailoverError(retry(apiError(400)))).toBe(false);
  });

  test("a bug in our own code does not", () => {
    expect(isFailoverError(new TypeError("x is undefined"))).toBe(false);
    expect(isFailoverError("nope")).toBe(false);
  });
});

describe("tryOrder", () => {
  test("the conversation's model first, then the list", () => {
    expect(tryOrder(models, "b:1", new Cooldowns()).map((m) => m.ref)).toEqual(["b:1", "a:1", "c:1"]);
  });

  test("a model no longer configured is ignored", () => {
    expect(tryOrder(models, "gone:1", new Cooldowns()).map((m) => m.ref)).toEqual(["a:1", "b:1", "c:1"]);
  });

  test("models cooling down go last, the preferred one included, until the cooldown ends", () => {
    let now = 0;
    const cooldowns = new Cooldowns(60_000, () => now);
    cooldowns.markFailed("a:1");
    cooldowns.markFailed("b:1");
    expect(tryOrder(models, "b:1", cooldowns).map((m) => m.ref)).toEqual(["c:1", "a:1", "b:1"]);
    now = 60_001;
    expect(tryOrder(models, "b:1", cooldowns).map((m) => m.ref)).toEqual(["b:1", "a:1", "c:1"]);
  });
});

describe("withFailover", () => {
  test("moves to the next model on a failover error and marks the failed one", async () => {
    const cooldowns = new Cooldowns();
    const tried: string[] = [];
    const { value, entry } = await withFailover(
      models,
      async (m) => {
        tried.push(m.ref);
        if (m.ref === "a:1") throw apiError(503);
        return `answer from ${m.ref}`;
      },
      { cooldowns },
    );
    expect(tried).toEqual(["a:1", "b:1"]);
    expect(value).toBe("answer from b:1");
    expect(entry.ref).toBe("b:1");
    expect(cooldowns.isCooling("a:1")).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  test("never logs the provider's message, which can quote the request", async () => {
    await withFailover(models, async (m) => {
      if (m.ref === "a:1") throw apiError(429);
      return 1;
    }, { cooldowns: new Cooldowns() });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("provider said no");
  });

  test("a revoked key fails over and is logged as an error", async () => {
    await withFailover(models, async (m) => {
      if (m.ref === "a:1") throw apiError(401);
      return 1;
    }, { cooldowns: new Cooldowns() });
    expect(error).toHaveBeenCalledTimes(1);
  });

  test("any other error is thrown at once, without trying the next model", async () => {
    const tried: string[] = [];
    const run = withFailover(models, async (m) => {
      tried.push(m.ref);
      throw apiError(400);
    }, { cooldowns: new Cooldowns() });
    expect(run).rejects.toThrow("provider said no");
    await run.catch(() => {});
    expect(tried).toEqual(["a:1"]);
  });

  test("when every model fails, the last error is thrown", async () => {
    const run = withFailover(models, async (m) => {
      throw apiError(m.ref === "c:1" ? 502 : 503);
    }, { cooldowns: new Cooldowns() });
    const err = await run.catch((e) => e);
    expect((err as APICallError).statusCode).toBe(502);
  });

  test("a custom test and cause, for errors that wrap the provider's", async () => {
    class Wrapped extends Error {
      constructor(readonly inner: unknown) {
        super("wrapped");
      }
    }
    const { entry } = await withFailover(
      models,
      async (m) => {
        if (m.ref === "a:1") throw new Wrapped(apiError(503));
        return 1;
      },
      {
        cooldowns: new Cooldowns(),
        shouldFailOver: (e) => e instanceof Wrapped && isFailoverError(e.inner),
        causeOf: (e) => (e instanceof Wrapped ? e.inner : e),
      },
    );
    expect(entry.ref).toBe("b:1");
  });
});
