import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SHA = "a".repeat(40);
let dir: string;
let log: string;

/** A stand-in for docker: "missing" isn't in the registry, "intel" and "arm" are built for one chip only. */
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "set-live-"));
  log = join(dir, "moved");
  writeFileSync(
    join(dir, "docker"),
    `#!/usr/bin/env bash
case "$*" in
  *inspect*missing*) exit 1 ;;
  *inspect*intel*) echo '{"architecture":"amd64","os":"linux"}' ;;
  *inspect*arm*) echo '{"architecture":"arm64","os":"linux"}' ;;
  *inspect*) echo '{"linux/amd64":{"architecture":"amd64"},"linux/arm64":{"architecture":"arm64"}}' ;;
  *create*) echo "$*" >> "${"$"}MOVED" ;;
esac
`,
  );
  chmodSync(join(dir, "docker"), 0o755);
});
beforeEach(() => rmSync(log, { force: true }));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function setLive(...args: string[]) {
  const result = Bun.spawnSync([join(import.meta.dir, "../.github/scripts/set-live.sh"), ...args], {
    env: { PATH: `${dir}:${process.env.PATH}`, IMAGE_BASE: "registry/ns", MOVED: log },
  });
  return { code: result.exitCode, moved: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [] };
}

test("points live at the commit's image, for each app", () => {
  expect(setLive(SHA, "web", "docs")).toEqual({
    code: 0,
    moved: ["web", "docs"].map(
      (app) => `buildx imagetools create --tag registry/ns/openbookings-${app}:live registry/ns/openbookings-${app}:${SHA}`,
    ),
  });
});

test("moves nothing when one image is missing", () => {
  expect(setLive(SHA, "web", "missing")).toEqual({ code: 1, moved: [] });
});

test.each(["intel", "arm"])("moves nothing when one image is for %s only", (app) => {
  expect(setLive(SHA, "web", app)).toEqual({ code: 1, moved: [] });
});

test("refuses anything but a full commit sha", () => {
  expect(setLive("main", "web")).toEqual({ code: 1, moved: [] });
});
