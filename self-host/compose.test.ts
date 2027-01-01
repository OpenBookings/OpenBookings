import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Service = {
  environment?: Record<string, string>;
  ports?: { host_ip?: string; published: string; target: number }[];
  pull_policy?: string;
};

const APPS = ["web", "business", "support-bot", "admin", "siteminder", "invoice-job"];
const ALL = "tunnel,admin,jobs,siteminder";
let envDir: string;

beforeAll(() => {
  envDir = mkdtempSync(join(tmpdir(), "self-host-env-"));
  // Each file names itself, so a value shows which container it reached.
  for (const name of ["shared", ...APPS]) {
    writeFileSync(join(envDir, `${name}.env`), `FROM_${name.toUpperCase().replace("-", "_")}=1\n`);
  }
});
afterAll(() => rmSync(envDir, { recursive: true, force: true }));

function config(profiles: string, dir = envDir): { name: string; services: Record<string, Service> } {
  const result = Bun.spawnSync(
    ["docker", "compose", "--env-file", "/dev/null", "-f", join(import.meta.dir, "compose.yml"), "config", "--format", "json"],
    {
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        COMPOSE_PROFILES: profiles,
        ENV_DIR: dir,
        TUNNEL_TOKEN: "the-tunnel-token",
        CRON_SECRET: "the-cron-secret",
        INVOICE_JOB_SECRET: "the-invoice-secret",
      },
    },
  );
  if (!result.success) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

const having = (services: Record<string, Service>, value: (env: Record<string, string>) => unknown) =>
  Object.keys(services).filter((name) => value(services[name]!.environment ?? {})).sort();

describe("what runs", () => {
  test("everything is one project", () => expect(config("").name).toBe("openbookings"));
  test("the sites and the support bot by default", () =>
    expect(Object.keys(config("").services).sort()).toEqual(["business", "docs", "support-bot", "web"]));
  test("the rest when switched on", () => {
    const { services } = config(ALL);
    expect(Object.keys(services).sort()).toEqual(
      ["admin", "business", "cloudflared", "docs", "invoice-job", "jobs", "siteminder", "support-bot", "web"],
    );
  });
  test("invoices are always made by the released version", () =>
    expect(config("admin").services["invoice-job"]!.pull_policy).toBe("always"));
  test("without settings files too, so one app can run with only its own", () =>
    expect(Object.keys(config(ALL, "/nonexistent").services)).toHaveLength(9));
});

describe("who can reach what", () => {
  test("ports are open on this computer only, and admin has none", () => {
    const { services } = config(ALL);
    const ports = Object.values(services).flatMap((service) => service.ports ?? []);
    expect(ports.map((port) => port.published).sort()).toEqual(["8080", "8081", "8082", "8083", "8084"]);
    expect(ports.every((port) => port.host_ip === "127.0.0.1")).toBe(true);
    expect(services.admin!.ports).toBeUndefined();
  });
  test("each app gets its own settings; only web and business the shared ones", () => {
    const { services } = config(ALL);
    expect(having(services, (env) => env.FROM_SHARED)).toEqual(["business", "web"]);
    for (const app of APPS) {
      expect(having(services, (env) => env[`FROM_${app.toUpperCase().replace("-", "_")}`])).toEqual([app]);
    }
  });
  test("the tunnel token and the jobs' secret go no further than needed", () => {
    const { services } = config(ALL);
    expect(having(services, (env) => env.TUNNEL_TOKEN)).toEqual(["cloudflared"]);
    expect(having(services, (env) => env.CRON_SECRET)).toEqual(["business", "jobs", "support-bot", "web"]);
    expect(having(services, (env) => env.INVOICE_JOB_SECRET)).toEqual(["admin", "invoice-job"]);
  });
});

/** Not for these files: only for development or a build, or set in compose.yml or .env. */
const ELSEWHERE = new Set([
  "TESTING", "EMAIL_TRANSPORT", "STRIPE_CONNECT_ACCOUNT_ID", "TASKS_INLINE", "TASKS_AUTH_DISABLED", "ADMIN_SUPER_MODE",
  "SENTRY_AUTH_TOKEN", "AUTH_COOKIE_PREFIX", "SITEMINDER_RUN_MODE", "CRON_SECRET", "DATABASE_URL_DIRECT",
  "ADMIN_WEB_URL", "ADMIN_BUSINESS_URL", "ADMIN_SUPPORT_URL",
]);
const names = (file: string) =>
  [...readFileSync(join(import.meta.dir, file), "utf8").matchAll(/^(?:# ?)?([A-Z][A-Z0-9_]+)=/gm)].map((match) => match[1]!);

describe("the settings examples", () => {
  for (const app of ["web", "business", "support-bot", "admin", "siteminder"]) {
    test(`${app}: every setting of the app is there`, () => {
      const shared = app === "web" || app === "business" ? names("env/shared.env.example") : [];
      const here = new Set([...names(`env/${app}.env.example`), ...shared]);
      const missing = names(`../apps/${app}/.env.example`).filter(
        (name) =>
          !here.has(name) &&
          !ELSEWHERE.has(name) &&
          // Fixed when the image is built. The support bot isn't built by Next and reads them itself.
          !(name.startsWith("NEXT_PUBLIC_") && app !== "support-bot") &&
          // Admin must not have the full database login.
          !(name === "DATABASE_URL" && app === "admin"),
      );
      expect(missing).toEqual([]);
    });
  }
  test("none offers a setting that compose.yml decides: it would do nothing there", () => {
    const { services } = config(ALL);
    for (const app of ["web", "business", "support-bot", "admin", "siteminder", "invoice-job"]) {
      const offered = names(`env/${app}.env.example`).filter((name) => name in (services[app]!.environment ?? {}));
      expect([app, offered]).toEqual([app, []]);
    }
  });
  test("one per settings file in compose.yml", () => {
    const used = [...readFileSync(join(import.meta.dir, "compose.yml"), "utf8").matchAll(/\/([a-z-]+\.env)"/g)];
    expect(readdirSync(join(import.meta.dir, "env")).filter((f) => f.endsWith(".example")).sort()).toEqual(
      [...new Set(used.map((match) => `${match[1]}.example`))].sort(),
    );
  });
});
