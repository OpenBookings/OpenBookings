/**
 * "Did you mean jan@gmail.com?", for the sign-in forms. A guess, never a
 * refusal: sending again sends the address as typed. Runs in the browser, so
 * nothing here may import server code.
 *
 * Catches typos in domains that do exist (gmial.com takes mail, someone
 * else's), which the DNS check in ./email-domain.ts can't.
 */

/** Said on the field when an address's domain can't receive email (./email-domain.ts). */
export const UNDELIVERABLE_EMAIL = "This address can't receive email. Check it for typos.";

/** What people meant. Long names only: one letter off a short one (live.nl) is often a real company. */
const COMMON_DOMAINS = [
  "gmail.com",
  "hotmail.com",
  "hotmail.nl",
  "hotmail.be",
  "hotmail.fr",
  "hotmail.de",
  "hotmail.co.uk",
  "outlook.com",
  "icloud.com",
  "yahoo.com",
  "ziggo.nl",
  "kpnmail.nl",
  "upcmail.nl",
  "xs4all.nl",
  "telenet.be",
  "protonmail.com",
];

/** Real mail providers one letter away from one of those. */
const REAL_LOOKALIKES = new Set(["mail.com", "email.com", "ymail.com"]);

/** Slips for .com. Country domains (hotmail.no, yahoo.ca) are real, so an unknown ending isn't one. */
const COM_TYPOS = new Set(["con", "cm", "om", "co", "cmo", "ocm", "vom", "xom", "cim", "comm", "coom", "cpm", "c"]);

/** One letter added, left out, replaced, or swapped with its neighbour. */
function oneSlipApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const restA = a.slice(start, a.length - end);
  const restB = b.slice(start, b.length - end);
  if (restA.length <= 1 && restB.length <= 1) return true;
  return restA.length === 2 && restB.length === 2 && restA[0] === restB[1] && restA[1] === restB[0];
}

function split(domain: string): [name: string, ending: string] {
  const dot = domain.indexOf(".");
  return dot < 0 ? [domain, ""] : [domain.slice(0, dot), domain.slice(dot + 1)];
}

/** The address they probably meant, or null. */
export function suggestEmail(typed: string): string | null {
  const email = typed.trim();
  const at = email.lastIndexOf("@");
  if (at < 1) return null;
  const domain = email.slice(at + 1).toLowerCase();
  if (COMMON_DOMAINS.includes(domain) || REAL_LOOKALIKES.has(domain)) return null;

  const [name, ending] = split(domain);
  // Gmail has one domain; gmail.nl and the like are never it.
  const meant =
    name === "gmail"
      ? "gmail.com"
      : COMMON_DOMAINS.find((common) => {
          const [commonName, commonEnding] = split(common);
          const nameFits = name === commonName || oneSlipApart(name, commonName);
          const endingFits = ending === commonEnding || (commonEnding === "com" && COM_TYPOS.has(ending));
          return nameFits && endingFits;
        });
  return meant ? `${email.slice(0, at)}@${meant}` : null;
}
