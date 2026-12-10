/**
 * Language models are reached through @openbookings/ai only.
 *
 * The AI SDK sends a bare string model id to the Vercel AI Gateway, and `ai`
 * exports the gateway itself. Neither may be used: the gateway would make
 * Vercel a processor of the conversations we send. ESLint doesn't run on
 * apps/support-bot or packages/*, so this test is the lint rule:
 *
 * - no file anywhere imports the gateway (`@ai-sdk/gateway`, or `gateway` /
 *   `createGateway` from "ai");
 * - outside packages/ai, no file imports "ai" or "@ai-sdk/*" and no
 *   package.json depends on them, so every model comes from loadModels.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const OWN_DIR = "packages/ai/";
/** This file names the forbidden imports in its own patterns. */
const SELF = "packages/ai/src/no-gateway.test.ts";

const tracked = Bun.spawnSync(["git", "ls-files", "-z"], { cwd: ROOT }).stdout.toString().split("\0").filter(Boolean);
const sources = tracked.filter((f) => /\.(m|c)?[jt]sx?$/.test(f) && f !== SELF);
const manifests = tracked.filter((f) => f.endsWith("package.json"));
const read = (f: string) => readFileSync(ROOT + f, "utf8");

/** Module specifiers a file imports, requires or re-exports, with the names it takes. */
function imports(text: string): Array<{ from: string; names: string }> {
  const found: Array<{ from: string; names: string }> = [];
  const re = /(?:import|export)\s*(?:type\s*)?([\s\S]*?)\s*from\s*["']([^"']+)["']|(?:require|import)\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const m of text.matchAll(re)) found.push({ from: m[2] ?? m[3]!, names: m[1] ?? "" });
  return found;
}

const isSdk = (from: string) => from === "ai" || from.startsWith("ai/") || from.startsWith("@ai-sdk/");

test("the scan sees the repository", () => {
  expect(sources.length).toBeGreaterThan(100);
  expect(sources).toContain("packages/ai/src/providers.ts");
});

test("no file imports the Vercel AI Gateway", () => {
  const offenders = sources.flatMap((f) =>
    imports(read(f))
      .filter(({ from, names }) => from === "@ai-sdk/gateway" || (from === "ai" && /\b(gateway|createGateway)\b/.test(names)))
      .map((i) => `${f}: ${i.from}`),
  );
  expect(offenders).toEqual([]);
});

describe("outside packages/ai, the AI SDK is reached through @openbookings/ai", () => {
  test("no other file imports it", () => {
    const offenders = sources
      .filter((f) => !f.startsWith(OWN_DIR))
      .flatMap((f) => imports(read(f)).filter((i) => isSdk(i.from)).map((i) => `${f}: ${i.from}`));
    expect(offenders).toEqual([]);
  });

  test("no other package depends on it", () => {
    const offenders = manifests
      .filter((f) => !f.startsWith(OWN_DIR))
      .flatMap((f) => {
        const pkg = JSON.parse(read(f)) as Record<string, Record<string, string> | undefined>;
        const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
        return Object.keys(deps).filter(isSdk).map((d) => `${f}: ${d}`);
      });
    expect(offenders).toEqual([]);
  });
});
