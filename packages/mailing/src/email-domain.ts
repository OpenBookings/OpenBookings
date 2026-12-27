import { Resolver } from "node:dns/promises";
import { domainToASCII } from "node:url";
import { isTestingMode } from "@openbookings/demo";
import { SELF_HOSTED } from "@openbookings/site-config";

/**
 * Whether an address's domain can receive email, asked before we send to an
 * address someone just typed. A bounce costs sending reputation, and a typo
 * (gmail.con) is better said right away than in an inbox that doesn't exist.
 *
 * Only a certain no refuses: the domain doesn't exist, has neither a mail
 * server nor an address record (RFC 5321 falls back to the latter), or says
 * outright that it takes no mail (null MX, RFC 7505). A timeout or an error
 * lets the address through, as does a resolver that can't find
 * KNOWN_GOOD_DOMAIN either: then the fault is ours.
 *
 * Says nothing about the part before the @, and only the domain leaves the
 * server.
 */

export { UNDELIVERABLE_EMAIL } from "./email-typo";

const KNOWN_GOOD_DOMAIN = "gmail.com";
const QUERY_TIMEOUT_MS = 1_000;
/** Someone is waiting on a form; past this the address passes. */
const TOTAL_TIMEOUT_MS = 2_500;

/** Records found, [] for none. Throws when the resolver gave no answer. */
export type DomainLookup = {
  mx: (domain: string) => Promise<string[]>;
  addresses: (domain: string) => Promise<string[]>;
};

/**
 * No such record. Bun answers ENOTFOUND both for a domain that doesn't exist
 * and for one without this kind of record (Node says ENODATA for the latter),
 * so neither code may be read as "the domain doesn't exist".
 */
function noneFound(error: unknown): string[] {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "ENOTFOUND" || code === "ENODATA") return [];
  throw error;
}

export function dnsLookup(servers?: string[]): DomainLookup {
  const resolver = new Resolver({ timeout: QUERY_TIMEOUT_MS, tries: 2 });
  if (servers) resolver.setServers(servers);
  return {
    mx: async (domain) => (await resolver.resolveMx(domain).catch(noneFound)).map((r) => (typeof r === "string" ? r : r.exchange)),
    addresses: async (domain) =>
      (await Promise.all([resolver.resolve4(domain).catch(noneFound), resolver.resolve6(domain).catch(noneFound)])).flat(),
  };
}

async function accepts(domain: string, lookup: DomainLookup): Promise<boolean> {
  const servers = await lookup.mx(domain);
  if (servers.length > 0) return servers.some((host) => host !== "" && host !== ".");
  if ((await lookup.addresses(domain)).length > 0) return true;
  // Nothing found: only believe it from a resolver that finds what we know is there.
  return (await lookup.mx(KNOWN_GOOD_DOMAIN)).length === 0;
}

export async function emailDomainAcceptsMail(
  email: string,
  { lookup, timeoutMs = TOTAL_TIMEOUT_MS }: { lookup?: DomainLookup; timeoutMs?: number } = {},
): Promise<boolean> {
  // Printed, not sent: the test accounts live on domains that don't exist.
  if (!lookup && process.env.EMAIL_TRANSPORT?.trim() === "console") return true;
  // The self-host demo delivers everything to its own test inbox.
  if (!lookup && SELF_HOSTED && isTestingMode()) return true;

  const domain = domainToASCII(email.slice(email.lastIndexOf("@") + 1).trim());
  if (!domain) return false;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(true), timeoutMs);
  });
  try {
    return await Promise.race([accepts(domain, lookup ?? dnsLookup()), tooLate]);
  } catch {
    return true;
  } finally {
    clearTimeout(timer);
  }
}
