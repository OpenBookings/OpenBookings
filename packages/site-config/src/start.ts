import { readFileSync, writeFileSync } from "node:fs";
import { setSecurityHeaders } from "./csp";

type Env = Record<string, string | undefined>;

/** Without these a site starts and then fails on someone's first visit, sign-in or booking. */
const REQUIRED = [
  "DATABASE_URL",
  "NEXT_PUBLIC_WEB_URL",
  "NEXT_PUBLIC_BUSINESS_URL",
  "NEXT_PUBLIC_BRAND_NAME",
  "AUTH_BASE_URL",
  "AUTH_COOKIE_PREFIX",
  "BETTER_AUTH_SECRET",
  "STRIPE_SECRET_KEY",
];

export const missingSettings = (env: Env, required: string[] = REQUIRED) => required.filter((name) => !env[name]?.trim());

/**
 * Runs in a self-host image before its server: refuses to start without the
 * settings it needs, and puts the operator's own domains in the security
 * headers, which Next reads from this file when it starts.
 */
export function prepareSelfHosted(options: { manifestPath: string; policy: (env: Env) => string; siteUrl: string; env?: Env }): void {
  const env = options.env ?? process.env;
  const missing = missingSettings(env);
  if (missing.length > 0) {
    console.error(`Can't start: set ${missing.join(", ")}.`);
    process.exit(1);
  }
  const manifest = JSON.parse(readFileSync(options.manifestPath, "utf8"));
  writeFileSync(options.manifestPath, JSON.stringify(setSecurityHeaders(manifest, options.policy(env), env[options.siteUrl])));
}
