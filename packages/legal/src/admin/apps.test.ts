import { expect, test } from "bun:test";
import { runningApps } from "./apps";

test("asks every app which rules it knows, and says when one gives no usable answer", async () => {
  const answers: Record<string, () => Promise<Response>> = {
    "https://web.test/api/health": async () => Response.json({ status: "ok", policyVersions: ["a", "b"], legalFromDatabase: ["terms"] }),
    "https://old.test/": async () => Response.json({ status: "ok" }),
    "https://down.test/": async () => new Response("no", { status: 503 }),
    "https://gone.test/": async () => {
      throw new Error("ECONNREFUSED");
    },
  };
  const get = ((url: string) => answers[url]!()) as unknown as typeof fetch;
  const urls = { web: "https://web.test/api/health", old: "https://old.test/", down: "https://down.test/", gone: "https://gone.test/", unset: undefined };
  expect(await runningApps(urls, get)).toEqual([
    { app: "web", policyVersions: ["a", "b"], fromDatabase: ["terms"] },
    { app: "old", policyVersions: null, fromDatabase: null },
    { app: "down", policyVersions: null, fromDatabase: null },
    { app: "gone", policyVersions: null, fromDatabase: null },
    { app: "unset", policyVersions: null, fromDatabase: null },
  ]);
});
