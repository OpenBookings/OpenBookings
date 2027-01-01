/**
 * Compares the published legal texts with the code: the facts of every version
 * in force or announced. It reads the public addresses, never the database.
 *
 *   LEGAL_SITES=https://openbookings.co,https://business.openbookings.co \
 *     bun packages/legal/scripts/check-facts.ts [base commit]
 *
 * Exit 1 on a difference, and when a text can't be read while the changes since
 * the base commit touch a legal rule. Without a base commit (a manual run) that only warns.
 */
import { policyRules, knowsPolicyVersion } from "@openbookings/pricing";
import { LEGAL_FACTS, type FactKey } from "../src/facts";
import type { LegalDocument, LegalFacts } from "../src/types";
import { APP_FACTS, READ_FROM_VERSION } from "./app-facts";

/** Where what the code does and what the texts say is written. The files APP_FACTS reads are all in here. */
const LEGAL_RULES = [
  /^packages\/(pricing|legal)\//,
  /^apps\/(web|business)\/(content|lib)\/legal\//,
  /^apps\/web\/lib\/search\/recent-searches\.ts$/,
  /^packages\/apps-contract\/src\/schemas\.ts$/,
  /^packages\/auth\/src\/(host|invitation)\.ts$/,
  /^packages\/authz\/src\/host-(agreement|onboarding|privacy)\.ts$/,
  /^packages\/db\/src\/(consent|host-retention|support-bot-turns)\.ts$/,
  /^packages\/messaging\/src\/redaction\.ts$/,
  /^packages\/stripe\/src\/payments\/commission-rate\.ts$/,
];
export const touchesLegalRules = (paths: readonly string[]) => paths.some((path) => LEGAL_RULES.some((rule) => rule.test(path)));

/** Where a published version and the code say something else. */
export function factDifferences(document: LegalDocument, facts: LegalFacts, fromVersion: readonly FactKey[] = READ_FROM_VERSION): string[] {
  const policy = facts.cancellationPolicy;
  const rules = policy && knowsPolicyVersion(policy) ? policyRules(policy).freeCancellationHours : null;
  return Object.entries(facts).flatMap(([key, value]) => {
    if (key === "cancellationPolicy") return rules ? [] : [`the code has no rules called ${value}`];
    if (!Object.hasOwn(LEGAL_FACTS, key)) return [`the code doesn't know the fact ${key}`];
    const { label } = LEGAL_FACTS[key as FactKey];
    const ruled = { freeCancellationFlexHours: rules?.flex, freeCancellationStandardDays: rules && rules.standard / 24 };
    if (key in ruled) {
      const expected = ruled[key as keyof typeof ruled];
      return expected == null || expected === value ? [] : [`${label} is ${value} in the text and ${expected} in ${policy}`];
    }
    if (fromVersion.includes(key as FactKey)) return [];
    const expected = APP_FACTS[key as keyof typeof APP_FACTS];
    return expected === value ? [] : [`${label} is ${value} in the text and ${expected} in the code`];
  });
}

type Shown = { version: string; effectiveAt: string };
type Status = Partial<Record<LegalDocument, { inForce: Shown | null; upcoming: Shown | null }>>;

const day = (at: string) => new Date(at).toLocaleDateString("en-GB", { timeZone: "Europe/Amsterdam", day: "numeric", month: "long", year: "numeric" });
const address = (document: LegalDocument, version: string) => `/legal/${document.startsWith("host-") ? "" : "en/"}${document}/v/${version}.json`;

export async function checkPublished(sites: readonly string[], get: typeof fetch = fetch): Promise<{ differences: string[]; unread: string[]; notes: string[] }> {
  const differences: string[] = [];
  const unread: string[] = [];
  /** Not checked, and no reason to stop a pull request. */
  const notes: string[] = [];
  const read = async <T>(url: string): Promise<T | null> => {
    try {
      const response = await get(url, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
      if (response.ok) return (await response.json()) as T;
      if (response.status === 307) notes.push(`${url} asks to sign in`);
      else unread.push(`${url} answered ${response.status}`);
    } catch (error) {
      unread.push(`${url}: ${error instanceof Error ? error.message : error}`);
    }
    return null;
  };

  for (const site of sites) {
    const status = await read<Status>(`${site}/legal/current.json`);
    if (!status) continue;
    const documents = Object.entries(status) as [LegalDocument, NonNullable<Status[LegalDocument]>][];
    if (documents.length === 0) notes.push(`${site} shows no text from the database`);
    for (const [document, { inForce, upcoming }] of documents) {
      if (!inForce) unread.push(`${site} has no ${document} in force`);
      for (const shown of [inForce, upcoming]) {
        if (!shown) continue;
        const published = await read<{ facts: LegalFacts }>(`${site}${address(document, shown.version)}`);
        const name = `${document} ${shown.version}${shown === upcoming ? `, from ${day(shown.effectiveAt)}` : ""}`;
        if (published) differences.push(...factDifferences(document, published.facts).map((line) => `${name}: ${line}`));
      }
    }
  }
  return { differences, unread, notes };
}

if (import.meta.main) {
  const sites = (process.env.LEGAL_SITES ?? "").split(",").flatMap((site) => site.trim().replace(/\/$/, "") || []);
  if (sites.length === 0) throw new Error("Set LEGAL_SITES to the addresses of the guest and the business site");
  const base = process.argv[2];
  const changed = base ? Bun.spawnSync(["git", "diff", "--name-only", `${base}...HEAD`]) : null;
  if (changed && !changed.success) throw new Error(changed.stderr.toString());
  const touches = !!changed && touchesLegalRules(changed.stdout.toString().split("\n"));

  const { differences, unread, notes } = await checkPublished(sites);
  for (const line of differences) console.log(`::error::${line}. If the change is meant, see READ_FROM_VERSION in packages/legal/scripts/app-facts.ts.`);
  for (const line of notes) console.log(`::notice::Legal texts not checked: ${line}`);
  for (const line of unread) console.log(`::${touches ? "error" : "warning"}::Legal texts not checked: ${line}`);
  if (differences.length > 0 || (touches && unread.length > 0)) process.exit(1);
  if (differences.length + unread.length + notes.length === 0) console.log("The published legal texts and the code agree");
}
