/** The scheduled jobs of both sites (the `jobs` service in compose.yml). Times are UTC. */
export type Job = { site: "WEB_INTERNAL_URL" | "BUSINESS_INTERNAL_URL"; path: string; every?: number; at?: string };

export const JOBS: Job[] = [
  { site: "WEB_INTERNAL_URL", path: "reconcile-payments", every: 15 },
  { site: "WEB_INTERNAL_URL", path: "review-moderation", every: 15 },
  { site: "WEB_INTERNAL_URL", path: "review-invitations", every: 60 },
  { site: "BUSINESS_INTERNAL_URL", path: "messaging-retention", at: "03:00" },
  { site: "BUSINESS_INTERNAL_URL", path: "pii-retention", at: "03:30" },
  { site: "BUSINESS_INTERNAL_URL", path: "consent-retention", at: "04:00" },
  { site: "BUSINESS_INTERNAL_URL", path: "host-retention", at: "04:15" },
];

/** The jobs for this minute. */
export function due(now: Date): Job[] {
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const clock = now.toISOString().slice(11, 16);
  return JOBS.filter((job) => (job.every ? minutes % job.every === 0 : job.at === clock));
}

async function run(job: Job): Promise<void> {
  try {
    const response = await fetch(`${process.env[job.site]}/api/cron/${job.path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
      signal: AbortSignal.timeout(10 * 60_000),
    });
    console.log(`${new Date().toISOString()} ${job.path} ${response.status} ${(await response.text()).slice(0, 300)}`);
  } catch (error) {
    console.error(`${new Date().toISOString()} ${job.path} failed: ${error instanceof Error ? error.message : error}`);
  }
}

if (import.meta.main) {
  process.on("SIGTERM", () => process.exit(0));
  for (;;) {
    await Bun.sleep(60_000 - (Date.now() % 60_000));
    for (const job of due(new Date())) void run(job);
  }
}
