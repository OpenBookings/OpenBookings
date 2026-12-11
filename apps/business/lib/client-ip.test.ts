import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { clientIp, clientIpOrNull } from "./client-ip";

const headers = (entries: Record<string, string>) => new Headers(entries);

describe("the client's IP", () => {
  test("Cloudflare's address wins over a forwarded-for chain the client can write", () => {
    expect(clientIp(headers({ "cf-connecting-ip": "198.51.100.9", "x-forwarded-for": "203.0.113.66, 198.51.100.9" }))).toBe(
      "198.51.100.9",
    );
  });

  test("then x-real-ip, then the leftmost forwarded-for entry", () => {
    expect(clientIp(headers({ "x-real-ip": "198.51.100.10", "x-forwarded-for": "203.0.113.66" }))).toBe("198.51.100.10");
    expect(clientIp(headers({ "x-forwarded-for": " 203.0.113.66 , 10.0.0.1" }))).toBe("203.0.113.66");
  });

  test("none: unknown, or null for records that keep no IP rather than a placeholder", () => {
    expect(clientIp(headers({}))).toBe("unknown");
    expect(clientIpOrNull(headers({ "cf-connecting-ip": "  " }))).toBeNull();
  });
});

describe("one place reads the IP headers", () => {
  // Sign-in rate limits, Host Agreement acceptances (self and link) and the
  // tax-inclusive rates confirmation all record or bucket by this IP.
  test("no other source file reads x-forwarded-for, x-real-ip or cf-connecting-ip", () => {
    const root = join(import.meta.dir, "..");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name === ".next" || name.startsWith(".")) continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
          const rel = relative(root, path);
          if (rel === join("lib", "client-ip.ts")) continue;
          if (/["'`](x-forwarded-for|x-real-ip|cf-connecting-ip)["'`]/.test(readFileSync(path, "utf8"))) offenders.push(rel);
        }
      }
    };
    for (const dir of ["app", "lib", "components"]) walk(join(root, dir));
    expect(offenders).toEqual([]);
  });
});
