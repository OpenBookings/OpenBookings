import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { mockModules } from "@/lib/mock-modules";
import { SECTION_IDS } from "@/app/(dashboard)/dashboard/listings/property/_lib/types";
import {
  checklistProgress,
  checklistRows,
  goLiveBlockers,
  type ChecklistFacts,
  type StripeState,
} from "@/lib/go-live/checklist";

await mockModules(import.meta.dir, {
  "next/navigation": () => ({
    usePathname: () => "/dashboard",
    useRouter: () => ({ refresh: () => {} }),
    useSearchParams: () => new URLSearchParams(),
  }),
  "@/lib/go-live/actions": () => ({ goLive: async () => ({ ok: true, alreadyLive: false }) }),
}, ["@/lib/go-live/actions"]);

const { SetupPanel, CompanyDetailsNotice, stripeView } = await import("./setup-panel");

function facts(done: boolean): ChecklistFacts {
  const sections = Object.fromEntries(
    SECTION_IDS.map((id) => [id, { complete: done || id === "contact" || id === "tourist-tax", missing: [] }]),
  ) as unknown as ChecklistFacts["sections"];
  return {
    sections,
    hasActiveRoom: done,
    hasPricedRate: done,
    ratesConfirmed: done,
    touristTaxRules: done ? 1 : 0,
    cancellationChosen: done,
    teamStarted: false,
    teamPasskeysDecided: false,
    canDecideTeamPasskeys: true,
    companyDetailsMissing: false,
    companyDetailsInvalid: false,
    readiness: [],
  };
}

function render(done: boolean, stripe: StripeState, canGoLive = true) {
  const f = facts(done);
  const rows = checklistRows(f);
  return renderToStaticMarkup(
    <SetupPanel
      data={{
        propertyId: "p1",
        hotelName: "Hotel De Gouden Leeuw",
        rows,
        progress: checklistProgress(rows),
        stripe,
        blockers: goLiveBlockers(f, stripe, { enforced: true }),
      }}
      canGoLive={canGoLive}
      hairline
    />,
  );
}

const goLiveButtons = (html: string) => html.match(/<button[^>]*>Go live<\/button>/g) ?? [];

describe("SetupPanel", () => {
  test("a fresh hotel: the concept's title, count, rows and a disabled Go live", () => {
    const html = render(false, "connected");
    expect(html).toContain("Get Hotel De Gouden Leeuw ready for guests");
    expect(html).toContain("Guests can&#x27;t find your hotel until you go live. Do these in any order.");
    expect(html).toContain("Company, hotel, agreement and payments are done");
    expect(html).toContain("4 of 11");
    for (const title of [
      "Add photos",
      "Describe your hotel",
      "Add your rooms",
      "Set your rates",
      "Tourist tax",
      "Cancellation policy",
      "Check-in times and house rules",
      "Invite your team",
    ]) {
      expect(html).toContain(title);
    }
    expect(html).toContain("Prices incl. VAT, not tourist tax. You confirm this here.");
    expect(html).toContain("5 min");
    expect(html).toContain("Optional");
    expect(html).toContain('href="/dashboard/listings/property?section=photos"');
    expect(html).toContain("When the required items are done, your hotel appears in search and guests can book.");
    expect(html).toContain(
      "Still needed: photos, description, rooms, rates, tourist tax, cancellation policy, check-in times.",
    );
    // The desktop button and the phone's sticky bar, both off.
    const buttons = goLiveButtons(html);
    expect(buttons.length).toBe(2);
    for (const b of buttons) expect(b).toContain('disabled=""');
    // The next row is marked, and only one.
    expect(html.match(/data-next="true"/g)?.length).toBe(1);
    // One spectrum hairline at most.
    expect(html.match(/spectrum-hairline/g)?.length).toBe(1);
  });

  test("everything done and Stripe connected: Go live is on, nothing still needed", () => {
    const html = render(true, "connected");
    expect(html).toContain("11 of 11");
    for (const b of goLiveButtons(html)) expect(b).not.toContain('disabled=""');
    expect(html).not.toContain("Still needed");
    expect(html).toContain("Connected");
  });

  test("Stripe still reviewing blocks Go live", () => {
    const html = render(true, "under-review");
    for (const b of goLiveButtons(html)) expect(b).toContain('disabled=""');
    expect(html).toContain("Still needed: Stripe.");
    expect(html).toContain("Stripe is checking");
  });

  test("a role that can't publish sees why", () => {
    const html = render(true, "connected", false);
    for (const b of goLiveButtons(html)) expect(b).toContain('disabled=""');
    expect(html).toContain("An owner or admin can take your hotel live.");
  });

  test("mint marks done rows only", () => {
    const html = render(false, "connected");
    // No row is done in a fresh hotel: no filled status circle.
    expect(html).not.toContain('data-done="true"');
    const done = render(true, "connected");
    expect(done.match(/data-done="true"/g)?.length).toBe(7);
  });
});

describe("stripeView", () => {
  test("Part D's states, in the console's words", () => {
    expect(stripeView("connected")).toMatchObject({ label: "Connected", tone: "positive", action: null });
    expect(stripeView("under-review")).toMatchObject({ label: "Stripe is checking", tone: "attention", action: null });
    expect(stripeView("needs-details")).toMatchObject({
      label: "More details needed",
      tone: "attention",
      action: "continue",
    });
    expect(stripeView("no-account")).toMatchObject({ label: "Not connected", action: "support" });
    expect(stripeView("unknown")).toMatchObject({ label: "Couldn't check", tone: "neutral", action: "check-again" });
  });
});

describe("CompanyDetailsNotice", () => {
  test("a live hotel without company details gets a non-blocking notice to billing", () => {
    const html = renderToStaticMarkup(<CompanyDetailsNotice />);
    expect(html).toContain("Complete company details");
    expect(html).toContain('href="/dashboard/finance/billing#billing-details"');
    expect(html).toContain('role="alert"');
  });
});
