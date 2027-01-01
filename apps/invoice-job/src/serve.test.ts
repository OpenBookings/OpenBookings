import { describe, expect, test } from "bun:test";
import { createRunner } from "./serve";

const SECRET = "the-secret";
/** Stands in for the job: prints its arguments and exits with the number in `--exit=`. */
const FAKE_JOB = [
  process.execPath,
  "-e",
  `const args = process.argv.slice(1); console.log(args.join(" ")); console.error("a warning");
   process.exit(Number(args.find((a) => a.startsWith("--exit="))?.slice(7) ?? 0));`,
  "--",
];

const request = (path: string, body?: unknown, token = SECRET) =>
  new Request(`http://invoice-job${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

async function run(args: string[]) {
  const runner = createRunner(SECRET, FAKE_JOB);
  const started = await runner.fetch(request("/runs", { args }));
  expect(started.status).toBe(202);
  const { runId } = (await started.json()) as { runId: string };
  await runner.idle();
  return (await runner.fetch(request(`/runs/${runId}`))).json() as Promise<Record<string, unknown>>;
}

describe("a run", () => {
  test("gets the arguments, and its output and result can be read", async () => {
    const result = await run(["--step=draft", "--dry-run"]);
    expect(result).toMatchObject({ state: "succeeded", exitCode: 0 });
    expect(result.output).toContain("--step=draft --dry-run");
    expect(result.output).toContain("a warning");
    expect(typeof result.finishedAt).toBe("string");
  });
  test("is blocked on exit 2 and failed on anything else", async () => {
    expect((await run(["--exit=2"])).state).toBe("blocked");
    expect((await run(["--exit=1"])).state).toBe("failed");
  });
  test("is failed when the job can't start", async () => {
    const runner = createRunner(SECRET, ["/nonexistent"]);
    const { runId } = (await (await runner.fetch(request("/runs", { args: ["--step=draft"] }))).json()) as { runId: string };
    await runner.idle();
    expect(await (await runner.fetch(request(`/runs/${runId}`))).json()).toMatchObject({ state: "failed" });
  });
  test("that hangs is stopped and failed, and the next one can start", async () => {
    const runner = createRunner(SECRET, [process.execPath, "-e", "setInterval(() => {}, 1000)", "--"], 200);
    const start = () => runner.fetch(request("/runs", { args: ["--step=draft"] }));
    const { runId } = (await (await start()).json()) as { runId: string };
    await runner.idle();
    const result = (await (await runner.fetch(request(`/runs/${runId}`))).json()) as Record<string, unknown>;
    expect(result.state).toBe("failed");
    expect(result.output).toContain("Stopped (SIGKILL)");
    expect((await start()).status).toBe(202);
    await runner.idle();
  });
  test("is the only one: a second is refused until it is done", async () => {
    const runner = createRunner(SECRET, FAKE_JOB);
    const start = () => runner.fetch(request("/runs", { args: ["--step=issue"] }));
    expect((await Promise.all([start(), start()])).map((r) => r.status).sort()).toEqual([202, 409]);
    await runner.idle();
    expect((await start()).status).toBe(202);
    await runner.idle();
  });
});

describe("who may start one", () => {
  const body = { args: ["--step=deliver"] };
  test("nobody without the secret", async () => {
    const runner = createRunner(SECRET, FAKE_JOB);
    expect((await runner.fetch(request("/runs", body, "wrong"))).status).toBe(401);
    expect((await runner.fetch(new Request("http://invoice-job/runs", { method: "POST" }))).status).toBe(401);
  });
  test("nobody while no secret is set, but it is healthy", async () => {
    for (const secret of [undefined, ""]) {
      const runner = createRunner(secret, FAKE_JOB);
      expect((await runner.fetch(request("/runs", body, String(secret)))).status).toBe(503);
      expect((await runner.fetch(request("/"))).status).toBe(200);
    }
  });
  test("only with options", async () => {
    const runner = createRunner(SECRET, FAKE_JOB);
    for (const args of [undefined, "--step=draft", ["serve"], [1]]) {
      expect((await runner.fetch(request("/runs", { args }))).status).toBe(400);
    }
  });
});

test("an unknown run is not found", async () => {
  expect((await createRunner(SECRET, FAKE_JOB).fetch(request("/runs/other"))).status).toBe(404);
});
