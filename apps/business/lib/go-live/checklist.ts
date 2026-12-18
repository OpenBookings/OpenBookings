import type { ReadinessItem } from "@openbookings/billing/readiness";
import type { SectionStatus } from "@/app/(dashboard)/dashboard/listings/_lib/editor";
import { MIN_LISTING_PHOTOS } from "@/app/(dashboard)/dashboard/listings/property/_lib/completion";
import type { SectionId } from "@/app/(dashboard)/dashboard/listings/property/_lib/types";

/**
 * What a hotel still needs before it can go live (Q4), as the Overview
 * checklist shows it, and the one rule that decides whether it may: Go live
 * on the Overview and the publish switch in the property editor both ask
 * goLiveBlockers, so they can never disagree.
 *
 * Pure and client-safe: the facts are loaded in server.ts.
 */

/** Company, hotel, agreement and payments: done by the time the dashboard opens. */
export const ONBOARDING_STEPS_DONE = 4;

export type ChecklistRowId =
  | "photos"
  | "description"
  | "rooms"
  | "rates"
  | "tourist-tax"
  | "cancellation"
  | "house-rules"
  | "guest-phone"
  | "company"
  | "team"
  | "team-passkeys";

export type ChecklistRow = {
  id: ChecklistRowId;
  title: string;
  /** One line under the title, or null. */
  hint: string | null;
  /** About how long it takes, in minutes. */
  minutes: number;
  /** The real page where it is done. */
  href: string;
  /** Optional rows never block and aren't counted. */
  required: boolean;
  done: boolean;
};

/** What the checklist is worked out from. */
export type ChecklistFacts = {
  /** The property editor's sections (completion.ts). */
  sections: Record<SectionId, SectionStatus>;
  /** At least one active room. */
  hasActiveRoom: boolean;
  /** An active rate plan with a price above zero, on an active room. */
  hasPricedRate: boolean;
  /** The organisation confirmed its rates include VAT, not tourist tax. */
  ratesConfirmed: boolean;
  /** Tourist tax rules of any kind; one without charges is "none here". */
  touristTaxRules: number;
  /** The host chose a cancellation tier (`cancellation_tier_set_at`, P3). */
  cancellationChosen: boolean;
  /** A second member, or an invitation waiting. */
  teamStarted: boolean;
  /** The organisation chose whether everyone needs a passkey (`auth_policy` has `requirePasskey`, true or false). */
  teamPasskeysDecided: boolean;
  /** The signed-in member is an owner or general manager (role owner/admin): only they decide it. */
  canDecideTeamPasskeys: boolean;
  /**
   * No TIN/RSIN or registration number, or the registered address isn't
   * complete (Q5: hosts from the old flow).
   */
  companyDetailsMissing: boolean;
  /**
   * The company's details are there but no longer pass the company step's
   * rules for its country (storedCompanyProblems): a hotel onboarded before
   * them is checked once more.
   */
  companyDetailsInvalid: boolean;
  /** What propertyReadiness still misses (Stripe left out); empty when the gate is off. */
  readiness: ReadinessItem[];
};

/** Where a hotel's connected account stands, for Go live. */
export type StripeState = "connected" | "under-review" | "needs-details" | "no-account" | "unknown";

export type GoLiveBlocker = ChecklistRowId | "stripe";

const EDITOR = "/dashboard/listings/property";
const section = (id: SectionId) => `${EDITOR}?section=${id}`;

/** "Describe your hotel" covers what guests read: the name and tagline, the overview, the area. */
const DESCRIPTION_SECTIONS: SectionId[] = ["identity", "overview", "location"];

const SECTION_ROW: Record<SectionId, ChecklistRowId> = {
  identity: "description",
  photos: "photos",
  overview: "description",
  policies: "house-rules",
  "tourist-tax": "tourist-tax",
  location: "description",
  contact: "guest-phone",
};

const READINESS_ROW: Record<ReadinessItem, GoLiveBlocker> = {
  stripe_account: "stripe",
  stripe_charges: "stripe",
  rates_confirmed: "rates",
  // The legal name and VAT number guests see come from Billing.
  legal_details: "company",
  billing_profile: "company",
  vat_id_verified: "company",
};

/** The row an incomplete editor section shows up under. */
export function blockerForSection(id: SectionId): GoLiveBlocker {
  return SECTION_ROW[id];
}

/** The row (or the Stripe block) a readiness item shows up under. */
export function blockerForReadiness(item: ReadinessItem): GoLiveBlocker {
  return READINESS_ROW[item];
}

/** How "Still needed" names each blocker. */
const SHORT: Record<GoLiveBlocker, string> = {
  photos: "photos",
  description: "description",
  rooms: "rooms",
  rates: "rates",
  "tourist-tax": "tourist tax",
  cancellation: "cancellation policy",
  "house-rules": "check-in times",
  "guest-phone": "phone for guests",
  company: "company details",
  team: "team",
  "team-passkeys": "team passkeys",
  stripe: "Stripe",
};

/**
 * The checklist, in the concept's order. "Phone for guests" and "Complete
 * company details" appear only while they are open: hotels from the old flow
 * may lack them; a hotel onboarded now never does. "Check company details"
 * is the same row for details that are there but fail the current rules.
 */
export function checklistRows(facts: ChecklistFacts): ChecklistRow[] {
  const s = facts.sections;
  const missing = new Set(facts.readiness);
  const descriptionTodo = DESCRIPTION_SECTIONS.find((id) => !s[id].complete);

  const rows: ChecklistRow[] = [
    {
      id: "photos",
      title: "Add photos",
      hint: `At least ${MIN_LISTING_PHOTOS}. The first one leads your page.`,
      minutes: 5,
      href: section("photos"),
      required: true,
      done: s.photos.complete,
    },
    {
      id: "description",
      title: "Describe your hotel",
      hint: "A tagline and a few lines guests read first",
      minutes: 5,
      href: section(descriptionTodo ?? "identity"),
      required: true,
      done: descriptionTodo === undefined,
    },
    {
      id: "rooms",
      title: "Add your rooms",
      hint: "Room types, beds, how many of each",
      minutes: 10,
      href: "/dashboard/listings/rooms",
      required: true,
      done: facts.hasActiveRoom,
    },
    {
      id: "rates",
      title: "Set your rates",
      // The rates-inclusive statement moved here from onboarding: the rates
      // page asks for the confirmation itself.
      hint: "Prices incl. VAT, not tourist tax. You confirm this here.",
      minutes: 10,
      href: "/dashboard/listings/rates-availability",
      required: true,
      done: facts.hasPricedRate && facts.ratesConfirmed && !missing.has("rates_confirmed"),
    },
    {
      id: "tourist-tax",
      title: "Tourist tax",
      hint: 'Your city\'s rules, or "none here"',
      minutes: 3,
      href: section("tourist-tax"),
      required: true,
      done: facts.touristTaxRules > 0 && s["tourist-tax"].complete,
    },
    {
      id: "cancellation",
      title: "Cancellation policy",
      hint: "Flex or Standard",
      minutes: 1,
      href: section("policies"),
      required: true,
      done: facts.cancellationChosen,
    },
    {
      id: "house-rules",
      title: "Check-in times and house rules",
      hint: null,
      minutes: 2,
      href: section("policies"),
      required: true,
      done: s.policies.complete,
    },
    {
      id: "guest-phone",
      title: "Phone for guests",
      hint: "Shown on your page with your company details",
      minutes: 2,
      href: section("contact"),
      required: true,
      done: s.contact.complete,
    },
    {
      id: "company",
      // Present but failing the current rules reads "Check"; anything missing, "Complete".
      title:
        facts.companyDetailsInvalid && !facts.companyDetailsMissing && !missing.has("billing_profile")
          ? "Check company details"
          : "Complete company details",
      hint: "Registration and tax numbers, registered address",
      minutes: 3,
      href: "/dashboard/finance/billing#billing-details",
      required: true,
      done:
        !facts.companyDetailsMissing &&
        !facts.companyDetailsInvalid &&
        !missing.has("billing_profile") &&
        !missing.has("legal_details") &&
        !missing.has("vat_id_verified"),
    },
    {
      id: "team",
      title: "Invite your team",
      hint: null,
      minutes: 1,
      href: "/dashboard/team",
      required: false,
      done: facts.teamStarted,
    },
    {
      id: "team-passkeys",
      title: "Team passkeys",
      hint: "Decide if everyone needs one",
      minutes: 1,
      // The team section of the Security page.
      href: "/account/security#team",
      required: false,
      done: facts.teamPasskeysDecided,
    },
  ];

  return rows.filter((row) => {
    if (row.id === "team-passkeys") return facts.canDecideTeamPasskeys;
    return !(row.id === "guest-phone" || row.id === "company") || !row.done;
  });
}

/** "4 of 11": the onboarding steps plus the required rows. */
export function checklistProgress(rows: ChecklistRow[]): { done: number; total: number } {
  const required = rows.filter((r) => r.required);
  return {
    done: ONBOARDING_STEPS_DONE + required.filter((r) => r.done).length,
    total: ONBOARDING_STEPS_DONE + required.length,
  };
}

/**
 * Why the hotel can't go live yet, in checklist order with Stripe last; empty
 * when it can. Every reason is a visible row or the Stripe block: an editor
 * section or a readiness item that isn't done makes its row open (see
 * blockerForSection / blockerForReadiness), and the row is what blocks.
 *
 * With the readiness gate off (`PROPERTY_READINESS_ENFORCE=off`) Stripe does
 * not block, as the publish gate never did then.
 */
export function goLiveBlockers(
  facts: ChecklistFacts,
  stripe: StripeState,
  opts: { enforced: boolean },
): GoLiveBlocker[] {
  const rows = checklistRows(facts);
  const blockers: GoLiveBlocker[] = rows.filter((r) => r.required && !r.done).map((r) => r.id);

  // Belt and braces: a section or readiness item whose row reads done would
  // be a hole in the mapping above. Block on it anyway.
  for (const id of Object.keys(facts.sections) as SectionId[]) {
    if (!facts.sections[id].complete) blockers.push(blockerForSection(id));
  }
  for (const item of facts.readiness) blockers.push(blockerForReadiness(item));
  if (opts.enforced && stripe !== "connected") blockers.push("stripe");
  if (!opts.enforced) {
    // The gate is off: readiness items were not loaded, and Stripe waits.
    const at = blockers.indexOf("stripe");
    if (at >= 0) blockers.splice(at, 1);
  }

  const order: GoLiveBlocker[] = [...rows.map((r) => r.id), "guest-phone", "company", "stripe"];
  return [...new Set(blockers)].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

/** "Still needed: photos, description, Stripe." Empty when nothing is. */
export function stillNeeded(blockers: GoLiveBlocker[]): string {
  if (blockers.length === 0) return "";
  return `Still needed: ${blockers.map((b) => SHORT[b]).join(", ")}.`;
}
