import { describe, expect, test } from "bun:test";
import { READINESS_ITEMS } from "@openbookings/billing/readiness";
import { SECTION_IDS, type SectionId } from "@/app/(dashboard)/dashboard/listings/property/_lib/types";
import { MIN_LISTING_PHOTOS } from "@/app/(dashboard)/dashboard/listings/property/_lib/completion";
import {
  blockerForReadiness,
  blockerForSection,
  checklistProgress,
  checklistRows,
  goLiveBlockers,
  stillNeeded,
  type ChecklistFacts,
  type ChecklistRow,
  type GoLiveBlocker,
} from "./checklist";

const allSections = (complete: boolean) =>
  Object.fromEntries(SECTION_IDS.map((id) => [id, { complete, missing: complete ? [] : ["x"] }])) as ChecklistFacts["sections"];

/** A hotel the day onboarding finished: nothing done yet, company details all there. */
function fresh(): ChecklistFacts {
  const sections = allSections(false);
  // Onboarding fills the contact section (email and phone for guests) and
  // the address; tourist tax has no required fields.
  sections.contact = { complete: true, missing: [] };
  sections["tourist-tax"] = { complete: true, missing: [] };
  return {
    sections,
    hasActiveRoom: false,
    hasPricedRate: false,
    ratesConfirmed: false,
    touristTaxRules: 0,
    cancellationChosen: false,
    teamStarted: false,
    teamPasskeysDecided: false,
    canDecideTeamPasskeys: true,
    companyDetailsMissing: false,
    companyDetailsInvalid: false,
    readiness: ["rates_confirmed"],
  };
}

/** Everything done. */
function ready(): ChecklistFacts {
  return {
    sections: allSections(true),
    hasActiveRoom: true,
    hasPricedRate: true,
    ratesConfirmed: true,
    touristTaxRules: 1,
    cancellationChosen: true,
    teamStarted: false,
    teamPasskeysDecided: false,
    canDecideTeamPasskeys: true,
    companyDetailsMissing: false,
    companyDetailsInvalid: false,
    readiness: [],
  };
}

const ids = (rows: ChecklistRow[]) => rows.map((r) => r.id);
const row = (rows: ChecklistRow[], id: string) => rows.find((r) => r.id === id)!;

describe("checklistRows", () => {
  test("a fresh hotel: the concept's eight rows, in its order, none done", () => {
    const rows = checklistRows(fresh());
    expect(ids(rows)).toEqual([
      "photos",
      "description",
      "rooms",
      "rates",
      "tourist-tax",
      "cancellation",
      "house-rules",
      "team",
      "team-passkeys",
    ]);
    expect(rows.every((r) => !r.done)).toBe(true);
    expect(rows.map((r) => r.title)).toEqual([
      "Add photos",
      "Describe your hotel",
      "Add your rooms",
      "Set your rates",
      "Tourist tax",
      "Cancellation policy",
      "Check-in times and house rules",
      "Invite your team",
      "Team passkeys",
    ]);
  });

  test("hints and time estimates as in the concept", () => {
    const rows = checklistRows(fresh());
    expect(row(rows, "photos").hint).toBe(`At least ${MIN_LISTING_PHOTOS}. The first one leads your page.`);
    expect(row(rows, "photos").hint).toContain("At least 5.");
    expect(row(rows, "description").hint).toBe("A tagline and a few lines guests read first");
    expect(row(rows, "rooms").hint).toBe("Room types, beds, how many of each");
    expect(row(rows, "rates").hint).toBe("Prices incl. VAT, not tourist tax. You confirm this here.");
    expect(row(rows, "tourist-tax").hint).toBe('Your city\'s rules, or "none here"');
    expect(row(rows, "cancellation").hint).toBe("Flex or Standard");
    expect(row(rows, "house-rules").hint).toBeNull();
    expect(row(rows, "team").hint).toBeNull();
    expect(row(rows, "team-passkeys").hint).toBe("Decide if everyone needs one");
    expect(rows.map((r) => r.minutes)).toEqual([5, 5, 10, 10, 3, 1, 2, 1, 1]);
  });

  test("each row opens the real page", () => {
    const rows = checklistRows(fresh());
    expect(row(rows, "photos").href).toBe("/dashboard/listings/property?section=photos");
    expect(row(rows, "description").href).toBe("/dashboard/listings/property?section=identity");
    expect(row(rows, "rooms").href).toBe("/dashboard/listings/rooms");
    expect(row(rows, "rates").href).toBe("/dashboard/listings/rates-availability");
    expect(row(rows, "tourist-tax").href).toBe("/dashboard/listings/property?section=tourist-tax");
    expect(row(rows, "cancellation").href).toBe("/dashboard/listings/property?section=policies");
    expect(row(rows, "house-rules").href).toBe("/dashboard/listings/property?section=policies");
    expect(row(rows, "team").href).toBe("/dashboard/team");
    expect(row(rows, "team-passkeys").href).toBe("/account/security#team");
  });

  test("only the team rows are optional", () => {
    const rows = checklistRows(fresh());
    expect(rows.filter((r) => !r.required).map((r) => r.id)).toEqual(["team", "team-passkeys"]);
  });

  test("the team passkeys row shows only to owners and general managers; progress and blockers don't change", () => {
    const facts = fresh();
    const withRow = checklistRows(facts);
    facts.canDecideTeamPasskeys = false;
    const without = checklistRows(facts);
    expect(ids(without)).not.toContain("team-passkeys");
    expect(ids(without)).toContain("team");
    expect(checklistProgress(without)).toEqual(checklistProgress(withRow));
    expect(goLiveBlockers(facts, "connected", { enforced: true })).toEqual(
      goLiveBlockers({ ...facts, canDecideTeamPasskeys: true }, "connected", { enforced: true }),
    );
  });

  test("team passkeys sits right after the team row, is done once decided (either way), and never counts", () => {
    const facts = fresh();
    const rows = checklistRows(facts);
    expect(ids(rows).indexOf("team-passkeys")).toBe(ids(rows).indexOf("team") + 1);
    expect(row(rows, "team-passkeys")).toMatchObject({ required: false, done: false });
    const before = checklistProgress(rows);
    facts.teamPasskeysDecided = true;
    const decided = checklistRows(facts);
    expect(row(decided, "team-passkeys").done).toBe(true);
    expect(checklistProgress(decided)).toEqual(before);
    expect(goLiveBlockers(ready(), "connected", { enforced: true })).toEqual([]);
  });

  test("describe opens the first of its sections still to do", () => {
    const facts = fresh();
    facts.sections.identity = { complete: true, missing: [] };
    expect(row(checklistRows(facts), "description").href).toBe("/dashboard/listings/property?section=overview");
    facts.sections.overview = { complete: true, missing: [] };
    expect(row(checklistRows(facts), "description").href).toBe("/dashboard/listings/property?section=location");
    facts.sections.location = { complete: true, missing: [] };
    expect(row(checklistRows(facts), "description").done).toBe(true);
  });

  test("rates need a priced rate and the inclusive-rates confirmation", () => {
    const facts = ready();
    facts.ratesConfirmed = false;
    expect(row(checklistRows(facts), "rates").done).toBe(false);
    facts.ratesConfirmed = true;
    facts.hasPricedRate = false;
    expect(row(checklistRows(facts), "rates").done).toBe(false);
  });

  test("tourist tax is done by any rule, including \"none here\"", () => {
    const facts = fresh();
    facts.touristTaxRules = 1;
    expect(row(checklistRows(facts), "tourist-tax").done).toBe(true);
  });

  test("cancellation is done only by an explicit choice (P3)", () => {
    const facts = fresh();
    expect(row(checklistRows(facts), "cancellation").done).toBe(false);
    facts.cancellationChosen = true;
    expect(row(checklistRows(facts), "cancellation").done).toBe(true);
  });

  test("team is done with a second member or a pending invitation", () => {
    const facts = fresh();
    facts.teamStarted = true;
    expect(row(checklistRows(facts), "team").done).toBe(true);
  });

  test("an older host without a phone for guests gets that row", () => {
    const facts = fresh();
    facts.sections.contact = { complete: false, missing: ["Contact phone"] };
    const rows = checklistRows(facts);
    expect(ids(rows)).toContain("guest-phone");
    expect(row(rows, "guest-phone")).toMatchObject({
      title: "Phone for guests",
      href: "/dashboard/listings/property?section=contact",
      required: true,
      done: false,
    });
  });

  test("a host who finished the old flow without RSIN or registered address gets \"Complete company details\" (Q5)", () => {
    const facts = fresh();
    facts.companyDetailsMissing = true;
    const rows = checklistRows(facts);
    expect(row(rows, "company")).toMatchObject({
      title: "Complete company details",
      href: "/dashboard/finance/billing#billing-details",
      required: true,
      done: false,
    });
    // Before the optional row.
    expect(ids(rows).slice(-2)).toEqual(["team", "team-passkeys"]);
  });

  test("company details that are there but fail the current rules read \"Check company details\"", () => {
    const facts = fresh();
    facts.companyDetailsInvalid = true;
    expect(row(checklistRows(facts), "company")).toMatchObject({ title: "Check company details", required: true, done: false });
    // Missing wins: there is something to add before anything to check.
    facts.companyDetailsMissing = true;
    expect(row(checklistRows(facts), "company").title).toBe("Complete company details");
    expect(goLiveBlockers({ ...ready(), companyDetailsInvalid: true }, "connected", { enforced: true })).toEqual(["company"]);
  });

  test("a legal name or VAT number missing from Billing opens the company row, not the phone row", () => {
    const facts = { ...ready(), readiness: ["legal_details" as const] };
    const rows = checklistRows(facts);
    expect(ids(rows)).not.toContain("guest-phone");
    expect(row(rows, "company")).toMatchObject({ href: "/dashboard/finance/billing#billing-details", done: false });
  });

  test("the conditional rows are not there when there is nothing to do", () => {
    expect(ids(checklistRows(ready()))).not.toContain("guest-phone");
    expect(ids(checklistRows(ready()))).not.toContain("company");
  });
});

describe("checklistProgress", () => {
  test("the four onboarding steps count as done: 4 of 11", () => {
    expect(checklistProgress(checklistRows(fresh()))).toEqual({ done: 4, total: 11 });
  });

  test("the optional row is not counted, done or not", () => {
    const facts = fresh();
    facts.teamStarted = true;
    expect(checklistProgress(checklistRows(facts))).toEqual({ done: 4, total: 11 });
  });

  test("a conditional row adds to the total while it is open", () => {
    const facts = fresh();
    facts.companyDetailsMissing = true;
    expect(checklistProgress(checklistRows(facts))).toEqual({ done: 4, total: 12 });
  });

  test("everything done: 11 of 11", () => {
    expect(checklistProgress(checklistRows(ready()))).toEqual({ done: 11, total: 11 });
  });
});

describe("goLiveBlockers", () => {
  const on = { enforced: true };

  test("a ready hotel with Stripe connected has none", () => {
    expect(goLiveBlockers(ready(), "connected", on)).toEqual([]);
  });

  test("every required row not done blocks; the optional one never does", () => {
    expect(goLiveBlockers(fresh(), "connected", on)).toEqual([
      "photos",
      "description",
      "rooms",
      "rates",
      "tourist-tax",
      "cancellation",
      "house-rules",
    ]);
  });

  test("Stripe blocks until it is connected, including when we couldn't ask", () => {
    for (const state of ["under-review", "needs-details", "no-account", "unknown"] as const) {
      expect(goLiveBlockers(ready(), state, on)).toEqual(["stripe"]);
    }
  });

  test("with the readiness gate off, Stripe and the billing items don't block; the rows still do", () => {
    const facts = fresh();
    facts.readiness = [];
    expect(goLiveBlockers(facts, "no-account", { enforced: false })).not.toContain("stripe");
    expect(goLiveBlockers(facts, "no-account", { enforced: false })).toContain("photos");
  });

  test("every hidden blocker has a visible row or the Stripe block", () => {
    // Each editor section and each readiness item maps somewhere visible.
    for (const section of SECTION_IDS) {
      const facts = ready();
      facts.sections[section] = { complete: false, missing: ["x"] };
      const blockers = goLiveBlockers(facts, "connected", on);
      // tourist-tax has no required fields, so it can't be incomplete in
      // practice; it still maps to its row.
      expect(blockers).toEqual([blockerForSection(section)]);
      const rows = checklistRows(facts);
      expect(rows.find((r) => r.id === blockers[0])?.done).toBe(false);
    }
    for (const item of READINESS_ITEMS) {
      const facts = ready();
      facts.readiness = [item];
      const blockers = goLiveBlockers(facts, "connected", on);
      expect(blockers).toEqual([blockerForReadiness(item)]);
      if (blockers[0] !== "stripe") {
        expect(checklistRows(facts).find((r) => r.id === blockers[0])?.done).toBe(false);
      }
    }
  });

  test("section and readiness maps", () => {
    const expected: Record<SectionId, GoLiveBlocker> = {
      identity: "description",
      photos: "photos",
      overview: "description",
      policies: "house-rules",
      "tourist-tax": "tourist-tax",
      location: "description",
      contact: "guest-phone",
    };
    for (const id of SECTION_IDS) expect(blockerForSection(id)).toBe(expected[id]);
    expect(blockerForReadiness("stripe_account")).toBe("stripe");
    expect(blockerForReadiness("stripe_charges")).toBe("stripe");
    expect(blockerForReadiness("rates_confirmed")).toBe("rates");
    expect(blockerForReadiness("legal_details")).toBe("company");
    expect(blockerForReadiness("billing_profile")).toBe("company");
    expect(blockerForReadiness("vat_id_verified")).toBe("company");
  });
});

describe("stillNeeded", () => {
  test("names what is left, as the concept writes it", () => {
    expect(stillNeeded(goLiveBlockers(fresh(), "connected", { enforced: true }))).toBe(
      "Still needed: photos, description, rooms, rates, tourist tax, cancellation policy, check-in times.",
    );
    expect(stillNeeded(["company", "stripe"])).toBe("Still needed: company details, Stripe.");
    expect(stillNeeded([])).toBe("");
  });
});
