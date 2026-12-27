import type { Payload } from "payload";
import { Client } from "pg";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

const NAME = "openbookings_legal_test";

/** An empty database next to the local test database: the legal site has its own, apart from the platform's. */
async function createTestDatabase(testDatabaseUrl: string): Promise<string> {
  const url = new URL(testDatabaseUrl);
  if (!LOCAL.has(url.hostname)) throw new Error(`Tests only run against a local database, not ${url.hostname}`);
  const admin = new Client({ connectionString: testDatabaseUrl });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${NAME}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${NAME}"`);
  } finally {
    await admin.end();
  }
  url.pathname = `/${NAME}`;
  return url.href;
}

let started: Promise<Payload> | undefined;

/** Payload on that database. One for all test files: Payload keeps one per process. */
export function testPayload(): Promise<Payload> {
  started ??= (async () => {
    process.env.DATABASE_URL = await createTestDatabase(process.env.DATABASE_URL!);
    process.env.PAYLOAD_SECRET = "test";
    const [{ getPayload }, { default: config }, { migrations }] = await Promise.all([
      import("payload"),
      import("@/payload.config"),
      import("@/migrations"),
    ]);
    const payload = await getPayload({ config });
    await payload.db.migrate({ migrations: migrations as never });
    return payload;
  })();
  return started;
}

/** Editor content with one paragraph. */
export function paragraph(text: string) {
  return {
    root: {
      type: "root", version: 1, format: "" as const, indent: 0, direction: null,
      children: [
        {
          type: "paragraph", version: 1, format: "" as const, indent: 0, direction: null, textFormat: 0,
          children: [{ type: "text", version: 1, text, format: 0, detail: 0, mode: "normal", style: "" }],
        },
      ],
    },
  };
}
