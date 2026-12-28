import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { due, JOBS, type Job, retryInMs, slot } from "./jobs";

const at = (time: string) => new Date(`2026-12-28T${time}:00Z`);
const daily: Job = { url: "BUSINESS_URL", path: "/daily", at: "03:00" };
const quarterly: Job = { url: "WEB_URL", path: "/quarterly", every: 15 };
const pick = (jobs: Job[], now: Date, done = new Map<string, number>(), running = new Set<string>()) =>
  due(now, done, running, jobs).map((job) => job.path);

test("runs the jobs the docs list, at the times they give", () => {
  const page = readFileSync(
    join(import.meta.dir, "../apps/docs/content/docs/self-hosted/how-to/schedule-the-background-jobs.mdx"),
    "utf8",
  );
  const rows = [...page.matchAll(/^\| [^|]+ \| `POST \{(\w+)\}(\/\S+)` \| ([^|]+) \|/gm)].map(([, app, path, when]) => ({
    url: `${app!.toUpperCase()}_URL`,
    path,
    when: when!.trim(),
  }));
  const when = (job: Job) =>
    job.at ? `daily, ${job.at}` : job.every === 60 ? "hourly" : `every ${job.every} minutes`;
  expect(rows).toHaveLength(10);
  expect(JOBS.map((job) => ({ url: job.url, path: job.path, when: when(job) }))).toEqual(rows as never);
});

describe("a daily job", () => {
  const ranYesterday = new Map([["/daily", slot(daily, new Date("2026-12-27T03:00:00Z"))]]);

  test("waits for its time", () => expect(pick([daily], at("02:59"), ranYesterday)).toEqual([]));
  test("runs at its time", () => expect(pick([daily], at("03:00"), ranYesterday)).toEqual(["/daily"]));
  test("runs later when the computer was off at its time", () =>
    expect(pick([daily], at("09:00"), ranYesterday)).toEqual(["/daily"]));
  test("runs once a day", () => {
    const done = new Map([["/daily", slot(daily, at("09:00"))]]);
    expect(pick([daily], at("09:01"), done)).toEqual([]);
    expect(pick([daily], at("23:59"), done)).toEqual([]);
  });
});

test("only a daily job that failed is tried again, an hour later", () => {
  expect(retryInMs(daily, 503)).toBe(3_600_000);
  expect(retryInMs(daily, 200)).toBeNull();
  expect(retryInMs(daily, 401)).toBeNull();
  expect(retryInMs(quarterly, 500)).toBeNull();
});

test("an interval job runs once per interval", () => {
  const done = new Map([["/quarterly", slot(quarterly, at("10:00"))]]);
  expect(pick([quarterly], at("10:14"), done)).toEqual([]);
  expect(pick([quarterly], at("10:15"), done)).toEqual(["/quarterly"]);
});

test("a job that is still running isn't started again", () => {
  expect(pick([quarterly], at("10:15"), new Map(), new Set(["/quarterly"]))).toEqual([]);
});

test("the SiteMinder job only runs with SiteMinder on", () => {
  const paths = (siteminder: boolean) => due(at("10:00"), new Map(), new Set(), JOBS, siteminder).map((job) => job.path);
  expect(paths(false)).not.toContain("/api/cron/app-delivery-watchdog");
  expect(paths(true)).toContain("/api/cron/app-delivery-watchdog");
});
