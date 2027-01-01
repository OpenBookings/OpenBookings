import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

/** What the admin console reads about a run (apps/admin/lib/invoice-runner.ts). */
type Run = {
  runId: string;
  state: "running" | "succeeded" | "blocked" | "failed";
  exitCode?: number;
  finishedAt?: string;
  output: string;
};

const MAX_OUTPUT = 200_000;
/** Far longer than a real run: one that takes this long hangs, and would block every later run. Steps can be rerun. */
const MAX_RUN_MS = 60 * 60_000;

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * Starts runs for the admin console, which has no database login of its own:
 *
 *   POST /runs { args: ["--step=draft"] }  202 { runId }, 409 while a run is going
 *   GET  /runs/<runId>                     the latest run only, 404 for any other
 *   GET  /                                 health
 *
 * Each run is a process of its own (`command` plus the arguments), which
 * checks the arguments itself. The latest run is kept in memory; the lasting
 * record is the step's `invoice_runs` row.
 */
export function createRunner(secret: string | undefined, command: string[], maxRunMs = MAX_RUN_MS) {
  let latest: Run | null = null;
  let finished: Promise<void> = Promise.resolve();

  const authorized = (request: Request) =>
    timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`));

  async function follow(run: Run, args: string[]) {
    try {
      const child = Bun.spawn([...command, ...args], {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout: maxRunMs,
        killSignal: "SIGKILL",
      });
      const read = async (stream: ReadableStream<Uint8Array>) => {
        const decoder = new TextDecoder();
        // The base tsconfig's DOM types don't know a stream can be iterated.
        for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
          process.stdout.write(chunk);
          run.output = (run.output + decoder.decode(chunk, { stream: true })).slice(-MAX_OUTPUT);
        }
      };
      await Promise.all([read(child.stdout), read(child.stderr)]);
      run.exitCode = await child.exited;
      if (child.signalCode) run.output += `\nStopped (${child.signalCode}): out of time or memory.`;
    } catch (error) {
      console.error(error);
      run.output += `\nCould not run the job: ${(error as Error).message}`;
    }
    run.finishedAt = new Date().toISOString();
    run.state = run.exitCode === 0 ? "succeeded" : run.exitCode === 2 ? "blocked" : "failed";
  }

  async function fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/") return new Response("ok");
    if (!secret) return Response.json({ error: "INVOICE_JOB_SECRET is not set on the invoice job" }, { status: 503 });
    if (!authorized(request)) return Response.json({ error: "INVOICE_JOB_SECRET is not the same on both sides" }, { status: 401 });

    if (request.method === "POST" && pathname === "/runs") {
      const body = (await request.json().catch(() => null)) as { args?: unknown } | null;
      const args = body?.args;
      if (!Array.isArray(args) || !args.every((arg): arg is string => typeof arg === "string" && arg.startsWith("--"))) {
        return Response.json({ error: "args must be a list of --options" }, { status: 400 });
      }
      if (latest?.state === "running") return Response.json({ error: "another run is still going" }, { status: 409 });
      const run: Run = { runId: randomUUID(), state: "running", output: "" };
      latest = run;
      finished = follow(run, args);
      return Response.json({ runId: run.runId }, { status: 202 });
    }
    if (request.method === "GET" && latest && pathname === `/runs/${latest.runId}`) return Response.json(latest);
    return Response.json({ error: "not found" }, { status: 404 });
  }

  return { fetch, idle: () => finished };
}

export function serve(command: string[]): void {
  const runner = createRunner(process.env.INVOICE_JOB_SECRET?.trim(), command);
  const server = Bun.serve({ port: Number(process.env.PORT ?? 8080), fetch: runner.fetch });
  console.log(`invoice-job: waiting for runs on port ${server.port}`);
  // An update stops the container: let the run finish first (stop_grace_period in compose.yml).
  process.on("SIGTERM", async () => {
    void server.stop();
    await runner.idle();
    process.exit(0);
  });
}
