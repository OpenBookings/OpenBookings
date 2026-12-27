import { Client } from "pg";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * An empty database next to the local test database, for one test file. The
 * legal site has its own database, so its tables never mix with the platform's.
 */
export async function createTestDatabase(testDatabaseUrl: string, name: string): Promise<string> {
  const url = new URL(testDatabaseUrl);
  if (!LOCAL.has(url.hostname)) throw new Error(`Tests only run against a local database, not ${url.hostname}`);
  const admin = new Client({ connectionString: testDatabaseUrl });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }
  url.pathname = `/${name}`;
  return url.href;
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
