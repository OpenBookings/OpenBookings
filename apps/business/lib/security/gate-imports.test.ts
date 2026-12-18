import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

/**
 * `getSessionForGate()` returns the session whatever the passkey gate decided.
 * It exists so a gated member can confirm with a backup code or add a passkey;
 * anywhere else it silently opens the gate. Only these may name it:
 *
 * - `lib/auth.ts`, which defines it;
 * - `lib/security/actions.ts`, the gate's server actions;
 * - `app/(gate)/`, the setup and confirm pages;
 * - `app/api/consent/route.ts`, which only stamps the visitor's own consent
 *   record with their user id (no hotel data). A gated session must still be
 *   able to link its cookie consent: a 401 there is permanent for the client.
 *
 * Every other source file must use `getServerSession()`. Test files are left
 * out: a mock of `@/lib/auth` that lists the export opens nothing.
 */

const APP_ROOT = join(import.meta.dir, "..", "..");
const SCANNED = ["app", "lib", "components"];
/** Source files at the app root (proxy.ts and the config files). */
const ROOT_FILES = () =>
  readdirSync(APP_ROOT).filter((name) => /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith(".d.ts"));
const ALLOWED_FILES = [
  join("lib", "auth.ts"),
  join("lib", "security", "actions.ts"),
  // Only the visitor's own consent record, no hotel data (see above).
  join("app", "api", "consent", "route.ts"),
];
const ALLOWED_DIRS = [join("app", "(gate)") + sep];

function gateBypassOffenders(files: { path: string; source: string }[]): string[] {
  return files
    .filter(({ path, source }) => {
      if (!/\bgetSessionForGate\b/.test(source)) return false;
      if (ALLOWED_FILES.includes(path)) return false;
      return !ALLOWED_DIRS.some((dir) => path.startsWith(dir));
    })
    .map(({ path }) => path)
    .sort();
}

function sourceFiles(): { path: string; source: string }[] {
  const out: { path: string; source: string }[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === ".next" || name.startsWith(".")) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
        out.push({ path: relative(APP_ROOT, full), source: readFileSync(full, "utf8") });
      }
    }
  };
  for (const dir of SCANNED) walk(join(APP_ROOT, dir));
  for (const name of ROOT_FILES()) out.push({ path: name, source: readFileSync(join(APP_ROOT, name), "utf8") });
  return out;
}

/**
 * Better Auth's own `auth.api.getSession` knows nothing of the passkey gate
 * (nor of the app check in sessionForApp): a page or action reading it opens
 * the gate as surely as getSessionForGate. Only these may call it:
 *
 * - `proxy.ts`, which runs the gate for pages;
 * - `lib/auth.ts`, which wraps it for everyone else;
 * - the login pages (`app/(auth)/login/page.tsx`, `app/(auth)/login/confirm/page.tsx`),
 *   which must tell a guest session from none and send a gated one to the gate.
 */
const RAW_SESSION_ALLOWED = [
  "proxy.ts",
  join("lib", "auth.ts"),
  join("app", "(auth)", "login", "page.tsx"),
  join("app", "(auth)", "login", "confirm", "page.tsx"),
];

function rawSessionOffenders(files: { path: string; source: string }[]): string[] {
  return files
    .filter(({ path, source }) => /\bapi\s*(\?\.|\.)\s*getSession\b/.test(source) && !RAW_SESSION_ALLOWED.includes(path))
    .map(({ path }) => path)
    .sort();
}

describe("getSessionForGate stays inside the gate", () => {
  test("lib/auth.ts defines it next to getServerSession", () => {
    const source = readFileSync(join(APP_ROOT, "lib", "auth.ts"), "utf8");
    expect(source).toMatch(/export const getSessionForGate\b/);
    expect(source).toMatch(/export const getServerSession\b/);
  });

  test("no source file outside lib/auth.ts, lib/security/actions.ts, app/(gate)/ and the consent route names it", () => {
    expect(gateBypassOffenders(sourceFiles())).toEqual([]);
  });

  test("no source file outside proxy.ts, lib/auth.ts and the login pages calls auth.api.getSession", () => {
    expect(rawSessionOffenders(sourceFiles())).toEqual([]);
  });

  test("the raw-session scan catches auth.api.getSession in any spelling and lets the allowed places through", () => {
    const files = [
      { path: join("app", "(dashboard)", "dashboard", "page.tsx"), source: `await auth.api.getSession({ headers: await headers() })` },
      { path: join("lib", "x.ts"), source: `const s = await auth.api\n  .getSession({ headers })` },
      { path: join("lib", "y.ts"), source: `auth?.api?.getSession({ headers })` },
      { path: "proxy.ts", source: `await auth.api.getSession({ headers: request.headers })` },
      { path: join("lib", "auth.ts"), source: `auth.api.getSession({ headers: await headers() })` },
      { path: join("app", "(auth)", "login", "page.tsx"), source: `auth.api.getSession({ headers: await headers() })` },
      { path: join("app", "(auth)", "login", "confirm", "page.tsx"), source: `auth.api.getSession({ headers: await headers() })` },
      { path: join("components", "z.tsx"), source: `authClient.getSession()` },
      { path: join("lib", "w.ts"), source: `getServerSession()` },
    ];
    expect(rawSessionOffenders(files)).toEqual([join("app", "(dashboard)", "dashboard", "page.tsx"), join("lib", "x.ts"), join("lib", "y.ts")].sort());
  });

  test("the scan catches an import, a re-export and a namespace use, and lets the allowed places through", () => {
    const files = [
      { path: join("app", "(dashboard)", "dashboard", "page.tsx"), source: `import { getSessionForGate } from "@/lib/auth";` },
      { path: join("lib", "reexport.ts"), source: `export { getSessionForGate as s } from "./auth";` },
      { path: join("components", "x.tsx"), source: `import * as a from "@/lib/auth"; a.getSessionForGate();` },
      { path: join("lib", "auth.ts"), source: `export const getSessionForGate = 1;` },
      { path: join("lib", "security", "actions.ts"), source: `import { getSessionForGate } from "@/lib/auth";` },
      { path: join("app", "(gate)", "security", "confirm", "page.tsx"), source: `import { getSessionForGate } from "@/lib/auth";` },
      { path: join("app", "(gate)x", "page.tsx"), source: `getSessionForGate` },
      { path: join("lib", "other.ts"), source: `getServerSession()` },
    ];
    expect(gateBypassOffenders(files)).toEqual(
      [join("app", "(dashboard)", "dashboard", "page.tsx"), join("app", "(gate)x", "page.tsx"), join("components", "x.tsx"), join("lib", "reexport.ts")].sort(),
    );
  });
});
