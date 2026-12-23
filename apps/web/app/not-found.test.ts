import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

/**
 * Next renders a segment's not-found.tsx along with every page under it, also
 * when the page exists. One that reads the request (cookies, headers) makes
 * all those pages dynamic, and a page cached on its first request, such as
 * /p/[hotel_slug], answers 500 instead (OPENBOOKINGS-GUESTS-1F).
 */

const WEB = resolve(import.meta.dir, "..");
const transpiler = new Bun.Transpiler({ loader: "tsx" });

function localFile(from: string, specifier: string): string | null {
  const base = specifier.startsWith("@/")
    ? join(WEB, specifier.slice(2))
    : specifier.startsWith(".")
      ? resolve(dirname(from), specifier)
      : null;
  if (!base) return null;
  const candidates = [base, `${base}.tsx`, `${base}.ts`, join(base, "index.tsx"), join(base, "index.ts")];
  return candidates.find((path) => /\.tsx?$/.test(path) && existsSync(path)) ?? null;
}

/** The files that import next/headers, reached from `entry` through the app's own modules. */
function requestReaders(entry: string): string[] {
  const seen = new Set<string>();
  const readers: string[] = [];
  const queue = [entry];
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const { path } of transpiler.scanImports(readFileSync(file, "utf8"))) {
      if (path === "next/headers") readers.push(relative(WEB, file));
      const next = localFile(file, path);
      if (next) queue.push(next);
    }
  }
  return readers;
}

const notFoundPages = [...new Bun.Glob("**/not-found.tsx").scanSync(join(WEB, "app"))].sort();

describe("not-found pages never read the request", () => {
  test("the root and hotel ones are covered", () => {
    expect(notFoundPages).toContain("not-found.tsx");
    expect(notFoundPages).toContain("p/[hotel_slug]/not-found.tsx");
  });

  test.each(notFoundPages)("%s", (page) => {
    expect(requestReaders(join(WEB, "app", page))).toEqual([]);
  });
});
