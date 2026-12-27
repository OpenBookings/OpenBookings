import { createHash } from "node:crypto";

/**
 * Addresses our email provider (Lettermint) won't deliver to (0081). It blocks
 * an address after a hard bounce or a spam complaint, and drops what we send
 * there without an error, so without this table a sign-in form would say
 * "check your inbox" about an email that never comes.
 *
 * Only a hash of what is blocked is kept: enough to answer "is this address
 * blocked?", not to list who is. (Someone holding the table can still test
 * addresses they already know, so it stays personal data.)
 *
 * Every function takes the query to run on, so it works in a transaction and
 * on the shared pool alike.
 */
type Run = (sql: string, values: unknown[]) => Promise<unknown[]>;

export type SuppressionType = "email" | "domain" | "extension";

export type Suppression = {
  /** Lettermint's id, which its removal names. */
  id: string;
  type: SuppressionType;
  value: string;
  reason: string;
};

function valueHash(type: SuppressionType, value: string): string {
  const normalized = value.trim().toLowerCase();
  return createHash("sha256")
    .update(`${type}:${type === "extension" ? normalized.replace(/^\./, "") : normalized}`)
    .digest("hex");
}

/** The hashes of every block that would stop email to this address: its own, its domain's, its extension's. */
function hashesFor(email: string): string[] {
  const domain = email.slice(email.lastIndexOf("@") + 1);
  const labels = domain.split(".");
  // hotel.co.uk: "co.uk" and "uk".
  const extensions = labels.slice(1).map((_, i) => labels.slice(i + 1).join("."));
  return [valueHash("email", email), valueHash("domain", domain), ...extensions.map((e) => valueHash("extension", e))];
}

/** Which of these addresses are blocked, as they were passed in. */
export async function suppressedEmails(emails: readonly string[], run: Run): Promise<Set<string>> {
  if (emails.length === 0) return new Set();
  const byEmail = emails.map((email) => ({ email, hashes: hashesFor(email) }));
  const rows = (await run(`SELECT DISTINCT value_hash FROM email_suppressions WHERE value_hash = ANY($1::text[])`, [
    byEmail.flatMap((e) => e.hashes),
  ])) as { value_hash: string }[];
  const blocked = new Set(rows.map((r) => r.value_hash));
  return new Set(byEmail.filter((e) => e.hashes.some((h) => blocked.has(h))).map((e) => e.email));
}

/** Safe to repeat: a delivery Lettermint sends twice changes nothing. */
export async function addSuppression({ id, type, value, reason }: Suppression, run: Run): Promise<void> {
  await run(
    `INSERT INTO email_suppressions (suppression_id, value_hash, reason) VALUES ($1, $2, $3)
     ON CONFLICT (suppression_id) DO NOTHING`,
    [id, valueHash(type, value), reason],
  );
}

export async function removeSuppression(id: string, run: Run): Promise<void> {
  await run(`DELETE FROM email_suppressions WHERE suppression_id = $1`, [id]);
}

/** For a deleted account: what we noted about this address itself. A block on its domain is not about the person. */
export async function forgetSuppressedEmail(email: string, run: Run): Promise<void> {
  await run(`DELETE FROM email_suppressions WHERE value_hash = $1`, [valueHash("email", email)]);
}

/**
 * Makes the table hold exactly these blocks, listed at `listedAt`; one the
 * webhook added since then stays. Run in a transaction.
 */
export async function replaceSuppressions(suppressions: readonly Suppression[], listedAt: Date, run: Run): Promise<void> {
  await run(`DELETE FROM email_suppressions WHERE suppression_id <> ALL($1::text[]) AND created_at < $2`, [
    suppressions.map((s) => s.id),
    listedAt,
  ]);
  for (const suppression of suppressions) await addSuppression(suppression, run);
}
