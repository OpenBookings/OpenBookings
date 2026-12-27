import path from "node:path";
import { fileURLToPath } from "node:url";
import { postgresAdapter } from "@payloadcms/db-postgres";
import { EXPERIMENTAL_TableFeature, lexicalEditor } from "@payloadcms/richtext-lexical";
import { buildConfig } from "payload";
import { Users } from "@/collections/users";
import { Versions } from "@/collections/versions";
import { migrations } from "@/migrations";

const dirname = path.dirname(fileURLToPath(import.meta.url));

export default buildConfig({
  // Payload refuses to start on an empty one.
  secret: process.env.PAYLOAD_SECRET ?? "",
  collections: [Versions, Users],
  admin: { user: Users.slug, importMap: { baseDir: dirname }, meta: { titleSuffix: " · Legal" } },
  editor: lexicalEditor({ features: ({ defaultFeatures }) => [...defaultFeatures, EXPERIMENTAL_TableFeature()] }),
  db: postgresAdapter({
    pool: { connectionString: process.env.DATABASE_URL },
    migrationDir: path.join(dirname, "migrations"),
    prodMigrations: migrations,
    // Locally the tables follow the code; anywhere else only migrations change them.
    push: process.env.NODE_ENV === "development",
  }),
  graphQL: { disable: true },
  telemetry: false,
  typescript: { outputFile: path.join(dirname, "payload-types.ts") },
});
