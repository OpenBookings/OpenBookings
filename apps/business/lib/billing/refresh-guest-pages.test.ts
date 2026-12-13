import { describe, expect, test } from "bun:test";
import { refreshGuestPages, settleBounded } from "./refresh-guest-pages";

const tick = () => new Promise((r) => setTimeout(r, 1));

describe("settleBounded", () => {
  test("never runs more than the limit at once, and runs every item", async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    await settleBounded([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await tick();
      running--;
      done.push(n);
    });
    expect(peak).toBe(4);
    expect(done.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  test("keeps going past a failure, results in the items' order", async () => {
    const results = await settleBounded(["a", "b", "c"], 2, async (s) => {
      if (s === "b") throw new Error("down");
      return s;
    });
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
  });

  test("nothing to do is fine", async () => {
    expect(await settleBounded([], 4, async () => {})).toEqual([]);
  });
});

describe("refreshGuestPages", () => {
  test("refreshes every hotel and logs each failure with the billing prefix", async () => {
    const refreshed: string[] = [];
    const logged: string[] = [];
    await refreshGuestPages(["canal", "dom", "loft"], {
      refresh: async (slug) => {
        if (slug === "dom") throw new Error("Cloudflare said no");
        refreshed.push(slug);
      },
      log: (message) => logged.push(message),
    });
    expect(refreshed.sort()).toEqual(["canal", "loft"]);
    expect(logged).toEqual(["[billing] refreshing the page of dom failed:"]);
  });

  test("never throws", async () => {
    await expect(
      refreshGuestPages(["a"], { refresh: async () => Promise.reject(new Error("x")), log: () => {} }),
    ).resolves.toBeUndefined();
  });
});
