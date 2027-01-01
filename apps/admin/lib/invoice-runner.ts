/**
 * Starts the invoice job in production. This app has no full-access database
 * URL, so the job runs in a container of its own (`invoice-job serve`,
 * apps/invoice-job/src/serve.ts) and is asked to start a run.
 *
 * Every call gives up after RUNNER_TIMEOUT_MS, so the invoices page never
 * hangs on it.
 */

const RUNNER_TIMEOUT_MS = 10_000;

export type RunnerConfig = { url: string; secret: string };

export type JobRunState = {
  state: "running" | "succeeded" | "blocked" | "failed";
  exitCode?: number;
  finishedAt?: string;
  output: string;
};

/** The two settings, or the names of the missing ones. */
export function runnerConfig(env: Record<string, string | undefined> = process.env): RunnerConfig | { missing: string[] } {
  const url = env.INVOICE_JOB_URL?.trim().replace(/\/+$/, "");
  const secret = env.INVOICE_JOB_SECRET?.trim();
  if (url && secret) return { url, secret };
  return { missing: [...(url ? [] : ["INVOICE_JOB_URL"]), ...(secret ? [] : ["INVOICE_JOB_SECRET"])] };
}

async function call<T>(cfg: RunnerConfig, path: string, init: RequestInit, timeoutMs: number): Promise<T> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(`${cfg.url}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${cfg.secret}`, "Content-Type": "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    text = await response.text();
  } catch (error) {
    throw new Error((error as Error).name === "TimeoutError" ? "the invoice job timed out" : `no invoice job at ${cfg.url}`);
  }
  let json: { error?: string } = {};
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON: the status below still says what happened.
  }
  if (!response.ok) throw new Error(json.error ?? `HTTP ${response.status}`);
  return json as T;
}

/** Starts a run with these arguments; the run id to follow it by. */
export async function startJobRun(cfg: RunnerConfig, args: string[], timeoutMs = RUNNER_TIMEOUT_MS): Promise<{ runId: string }> {
  const { runId } = await call<{ runId?: string }>(cfg, "/runs", { method: "POST", body: JSON.stringify({ args }) }, timeoutMs);
  if (!runId) throw new Error("no run started");
  return { runId };
}

/** The job only remembers its latest run, and forgets it when it restarts: then this throws "not found". */
export const getJobRun = (cfg: RunnerConfig, runId: string, timeoutMs = RUNNER_TIMEOUT_MS): Promise<JobRunState> =>
  call(cfg, `/runs/${encodeURIComponent(runId)}`, {}, timeoutMs);
