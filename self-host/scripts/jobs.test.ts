import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { due, JOBS } from "./jobs";

const paths = (time: string) => due(new Date(`2026-12-27T${time}:30Z`)).map((job) => job.path);

test("each job runs at its own time", () => {
  expect(paths("12:00")).toEqual(["reconcile-payments", "review-moderation", "review-invitations"]);
  expect(paths("12:15")).toEqual(["reconcile-payments", "review-moderation"]);
  expect(paths("12:07")).toEqual([]);
  expect(paths("03:30")).toEqual(["reconcile-payments", "review-moderation", "pii-retention"]);
});

test("every job is a route of its site", () => {
  for (const { site, path } of JOBS) {
    const app = site === "WEB_INTERNAL_URL" ? "web" : "business";
    expect(existsSync(new URL(`../../apps/${app}/app/api/cron/${path}/route.ts`, import.meta.url))).toBe(true);
  }
});
