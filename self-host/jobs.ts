/**
 * Runs the scheduled jobs of the apps (the `jobs` service in compose.yml).
 * What each does: apps/docs/content/docs/self-hosted/how-to/schedule-the-background-jobs.mdx.
 *
 * No imports: Compose runs this file as it is, in the stock Bun image.
 */
export type Job = {
  url: "WEB_URL" | "BUSINESS_URL" | "SUPPORT_URL";
  path: string;
  /** Minutes between runs. */
  every?: number;
  /** The time of a daily run, in UTC. */
  at?: string;
  only?: "siteminder";
};

export const JOBS: Job[] = [
  { url: "WEB_URL", path: "/api/cron/reconcile-payments", every: 15 },
  { url: "WEB_URL", path: "/api/cron/review-invitations", every: 60 },
  { url: "WEB_URL", path: "/api/cron/review-moderation", every: 15 },
  { url: "WEB_URL", path: "/api/cron/rules-check", at: "05:00" },
  { url: "BUSINESS_URL", path: "/api/cron/messaging-retention", at: "03:00" },
  { url: "BUSINESS_URL", path: "/api/cron/pii-retention", at: "03:30" },
  { url: "BUSINESS_URL", path: "/api/cron/consent-retention", at: "04:00" },
  { url: "BUSINESS_URL", path: "/api/cron/app-delivery-watchdog", every: 5, only: "siteminder" },
  { url: "BUSINESS_URL", path: "/api/cron/host-retention", at: "04:15" },
  { url: "BUSINESS_URL", path: "/api/cron/legal-notices", every: 5 },
  { url: "SUPPORT_URL", path: "/cron/support-retention", at: "04:30" },
  { url: "SUPPORT_URL", path: "/cron/support-conversation-retention", at: "04:45" },
];

/** Which run this moment belongs to. A new number means the job has to run, also when its exact time was missed. */
export function slot(job: Job, now: Date): number {
  const minutes = Math.floor(now.getTime() / 60_000);
  if (job.every) return Math.floor(minutes / job.every);
  const [hour, minute] = job.at!.split(":").map(Number);
  return Math.floor((minutes - hour! * 60 - minute!) / (24 * 60));
}

export function due(now: Date, done: Map<string, number>, running: Set<string>, jobs = JOBS, siteminder = false): Job[] {
  return jobs.filter(
    (job) => (siteminder || job.only !== "siteminder") && !running.has(job.path) && done.get(job.path) !== slot(job, now),
  );
}

/** A daily job that failed runs again an hour later; the others come round soon enough. */
export const retryInMs = (job: Job, status: number) => (job.at && status >= 500 ? 60 * 60_000 : null);

if (import.meta.main) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error("CRON_SECRET is not set");
    process.exit(1);
  }
  process.on("SIGTERM", () => process.exit(0));

  const siteminder = (process.env.COMPOSE_PROFILES ?? "").split(",").includes("siteminder");
  const done = new Map<string, number>();
  const running = new Set<string>();

  const run = async (job: Job, thisSlot: number) => {
    running.add(job.path);
    done.set(job.path, thisSlot);
    const log = (result: string) => console.log(`${new Date().toISOString()} ${job.path} ${result}`);
    try {
      const response = await fetch(`${process.env[job.url]}${job.path}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}` },
        signal: AbortSignal.timeout(10 * 60_000),
      });
      log(`${response.status} ${(await response.text()).slice(0, 300)}`);
      const wait = retryInMs(job, response.status);
      // Unless the next day's run came first.
      if (wait) setTimeout(() => done.get(job.path) === thisSlot && done.delete(job.path), wait);
    } catch (error) {
      // The app wasn't there, so nothing ran: try again. After a timeout it may have run.
      if ((error as Error).name !== "TimeoutError") done.delete(job.path);
      log(`failed: ${(error as Error).message}`);
    } finally {
      running.delete(job.path);
    }
  };

  for (;;) {
    const now = new Date();
    for (const job of due(now, done, running, JOBS, siteminder)) void run(job, slot(job, now));
    await Bun.sleep(30_000);
  }
}
