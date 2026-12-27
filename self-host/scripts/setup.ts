/**
 * Runs before the sites on every start (the `setup` service in compose.yml):
 *
 *   1. an empty database gets the schema; an existing one gets the migrations
 *      added since its version. Nothing is ever dropped or overwritten here;
 *   2. the photo bucket is created, readable by anyone, if it isn't there;
 *   3. with TESTING=true, sample hotels are added once.
 */
import { CreateBucketCommand, HeadBucketCommand, PutBucketPolicyCommand, S3Client } from "@aws-sdk/client-s3";
import type { Client } from "pg";
import { createSchema, loadSeed, withClient } from "@openbookings/testing/database";

function setting(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const exists = async (db: Client, table: string) =>
  (await db.query<{ found: boolean }>("SELECT to_regclass($1) IS NOT NULL AS found", [table])).rows[0]!.found;

/** The ways to pay a hotel can list (0015, 0021), without our CDN's logos: the site shows the names. */
const PAYMENT_METHODS = `
  INSERT INTO public.payment_methods (code, label, sort_order) VALUES
    ('visa', 'Visa', 10), ('mastercard', 'Mastercard', 20), ('amex', 'American Express', 30),
    ('wero', 'Wero', 40), ('applepay', 'Apple Pay', 50)
  ON CONFLICT (code) DO NOTHING`;

async function database(): Promise<void> {
  const url = setting("DATABASE_URL_DIRECT");
  // Not "no tables at all": the PostGIS image brings its own.
  const fresh = await withClient(url, async (db) => !(await exists(db, "public.properties")));
  if (fresh) {
    console.log("New database:");
    await createSchema(url);
  }
  // Records what a new database already has, and applies what an older one lacks.
  await import("../../packages/db/scripts/migrate-ci");
  await withClient(url, (db) => db.query(PAYMENT_METHODS));

  if (process.env.TESTING !== "true") return;
  const seeded = await withClient(url, async (db) => (await db.query(`SELECT 1 FROM public."user" WHERE id = 'seed-user-owner'`)).rowCount);
  if (!seeded) await loadSeed(url);
}

async function storage(): Promise<void> {
  // Only the bundled storage: someone else's bucket is theirs to set up.
  const endpoint = process.env.STORAGE_SETUP_ENDPOINT;
  if (!endpoint) return;
  const Bucket = setting("R2_BUCKET_NAME");
  const s3 = new S3Client({
    // Any name is fine to sign with, but a bucket is only made in this one.
    region: "us-east-1",
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId: setting("R2_ACCESS_KEY_ID"), secretAccessKey: setting("R2_SECRET_ACCESS_KEY") },
  });
  try {
    await s3.send(new HeadBucketCommand({ Bucket }));
  } catch (error) {
    if ((error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode !== 404) throw error;
    await s3.send(new CreateBucketCommand({ Bucket }));
  }
  const Policy = JSON.stringify({
    Version: "2012-10-17",
    Statement: [{ Effect: "Allow", Principal: { AWS: ["*"] }, Action: ["s3:GetObject"], Resource: [`arn:aws:s3:::${Bucket}/*`] }],
  });
  await s3.send(new PutBucketPolicyCommand({ Bucket, Policy }));
  console.log(`Photo storage ready (${Bucket})`);
}

await database();
await storage();
