/**
 * Warns when the published legal texts and the app's code state different
 * numbers. It blocks nothing (.github/workflows/legal-check.yml).
 *
 * Usage: bun apps/legal/scripts/check-numbers.ts [address of the legal site]
 */
import type { CurrentLegalFile } from "@openbookings/site-config/legal";
import { APP_NUMBERS, differences } from "../lib/app-numbers";
import { amsterdamToday } from "../lib/in-force";

const site = process.argv[2] ?? "https://legal.openbookings.co";
const response = await fetch(`${site}/current.json`, { signal: AbortSignal.timeout(30_000) });
if (!response.ok) throw new Error(`${site}/current.json answered ${response.status}`);

const found = differences((await response.json()) as CurrentLegalFile, APP_NUMBERS, amsterdamToday(new Date()));
for (const line of found) console.log(`::warning::${line}`);
if (found.length > 0) process.exitCode = 1;
