/**
 * Public settings (`NEXT_PUBLIC_*`), readable in the browser.
 *
 * Next writes a value that is set at build time into the bundle. The published
 * self-host images are built without any, so one image serves every operator:
 * there the server reads its environment and hands the values to the browser
 * in a script in <head> (`publicEnvScript`).
 */

/** Serves the same values, for the pages that script doesn't run on. */
const PUBLIC_ENV_PATH = "/api/public-env";

declare global {
  interface Window {
    __OB_ENV?: Record<string, string>;
  }
}

/**
 * A public setting, for code that also runs in the browser:
 * `publicEnv("NEXT_PUBLIC_X", process.env.NEXT_PUBLIC_X)`. The second argument
 * is spelled out because Next only fills in that literal text.
 */
export function publicEnv(name: `NEXT_PUBLIC_${string}`, builtIn: string | undefined): string | undefined {
  if (builtIn) return builtIn;
  return (typeof window === "undefined" ? process.env[name] : browserEnv()[name]) || undefined;
}

/**
 * A page that ends in notFound() reaches the browser as an empty shell, whose
 * <head> scripts never run. Only there are the values fetched, and without
 * `await`: the modules that need them are being evaluated right now.
 */
function browserEnv(): Record<string, string> {
  if (!window.__OB_ENV && process.env.NEXT_PUBLIC_SELF_HOSTED === "true") {
    const request = new XMLHttpRequest();
    request.open("GET", PUBLIC_ENV_PATH, false);
    request.send();
    window.__OB_ENV = request.status === 200 ? (JSON.parse(request.responseText) as Record<string, string>) : {};
  }
  return window.__OB_ENV ?? {};
}

/** This server's public settings, the empty ones left out. */
export function publicEnvValues(env: Record<string, string | undefined> = process.env): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[0].startsWith("NEXT_PUBLIC_") && !!entry[1]),
  );
}

/** The inline script that carries this server's public settings to the browser. */
export function publicEnvScript(env: Record<string, string | undefined> = process.env): string {
  // Escaped so that no value can close the <script> tag.
  const json = JSON.stringify(publicEnvValues(env)).replace(/[<>\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return `window.__OB_ENV=${json}`;
}
