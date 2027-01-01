import { afterAll, describe, expect, test } from "bun:test";
import { getJobRun, runnerConfig, startJobRun, type RunnerConfig } from "./invoice-runner";

const servers: { stop: (force?: boolean) => unknown }[] = [];
afterAll(() => servers.forEach((server) => void server.stop(true)));

function job(answer: (request: Request) => Response | Promise<Response>): RunnerConfig {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: answer });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}`, secret: "s3cret" };
}

test("runnerConfig names what is missing", () => {
  expect(runnerConfig({})).toEqual({ missing: ["INVOICE_JOB_URL", "INVOICE_JOB_SECRET"] });
  expect(runnerConfig({ INVOICE_JOB_URL: "http://invoice-job:8080", INVOICE_JOB_SECRET: " " })).toEqual({
    missing: ["INVOICE_JOB_SECRET"],
  });
  expect(runnerConfig({ INVOICE_JOB_URL: "http://invoice-job:8080/", INVOICE_JOB_SECRET: "s" })).toEqual({
    url: "http://invoice-job:8080",
    secret: "s",
  });
});

describe("startJobRun", () => {
  test("posts the arguments with the secret", async () => {
    let seen: unknown;
    const cfg = job(async (request) => {
      const { pathname } = new URL(request.url);
      seen = [request.method, pathname, request.headers.get("authorization"), await request.json()];
      return Response.json({ runId: "run-9" }, { status: 202 });
    });
    expect(await startJobRun(cfg, ["--step=draft"])).toEqual({ runId: "run-9" });
    expect(seen).toEqual(["POST", "/runs", "Bearer s3cret", { args: ["--step=draft"] }]);
  });
  test("a refusal throws with the job's own words", async () => {
    const cfg = job(() => Response.json({ error: "another run is still going" }, { status: 409 }));
    await expect(startJobRun(cfg, [])).rejects.toThrow("another run is still going");
  });
  test("an answer without a run throws", async () => {
    await expect(startJobRun(job(() => new Response("hello")), [])).rejects.toThrow("no run started");
  });
  test("a job that isn't there, or doesn't answer, is said so", async () => {
    await expect(startJobRun({ url: "http://127.0.0.1:1", secret: "s" }, [])).rejects.toThrow("no invoice job at http://127.0.0.1:1");
    await expect(startJobRun(job(() => new Promise(() => {})), [], 50)).rejects.toThrow("timed out");
  });
});

test("getJobRun reads the run", async () => {
  const run = { state: "blocked", exitCode: 2, finishedAt: "2027-01-01T10:00:00.000Z", output: "why" } as const;
  const cfg = job((request) => (new URL(request.url).pathname === "/runs/run-9" ? Response.json(run) : new Response(null, { status: 404 })));
  expect(await getJobRun(cfg, "run-9")).toEqual(run);
  await expect(getJobRun(cfg, "other")).rejects.toThrow("HTTP 404");
});
