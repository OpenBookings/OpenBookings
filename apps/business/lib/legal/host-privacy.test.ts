import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONSENT_SITES } from "@openbookings/analytics/consent-versions";
import { LAST_SIGN_IN_COOKIE, LAST_SIGN_IN_DAYS } from "@openbookings/auth/last-sign-in";
import {
  CONSENT_RETENTION_YEARS,
  ENQUIRY_NOTE_ACTIONS,
  ENQUIRY_NOTE_RETENTION_YEARS,
  INVITATION_RETENTION_DAYS,
  PRICE_HISTORY_RETENTION_YEARS,
  SMALL_HOTEL_ENQUIRY_ACTION,
  SECURITY_LOG_ACTIONS,
  SECURITY_LOG_RETENTION_YEARS,
  SUPPORT_BOT_RECORD_RETENTION_DAYS,
  SUPPORT_CONTEXT_RETENTION_HOURS,
  SUPPORT_CONVERSATION_RETENTION_YEARS,
} from "@openbookings/db";
import { DEFAULT_MESSAGE_RETENTION_DAYS } from "@openbookings/messaging/redaction";
import { MODERATION_RECORD_RETENTION_MONTHS } from "@openbookings/pricing";
import { HOST_SESSION_EXPIRES_IN_SECONDS, INVITATION_EXPIRES_IN_SECONDS } from "@openbookings/auth/host";
import { HOST_PRIVACY_TITLE, HOST_PRIVACY_VERSION } from "@openbookings/authz/host-privacy";
import { MIN_HOTEL_ROOMS, SIGN_REQUEST_TTL_DAYS } from "@openbookings/authz/host-onboarding";
import { HANDOFF_REASONS } from "@openbookings/support/handoff-reason";
import { HOST_PRIVACY_VERSIONS, currentHostPrivacyNotice, getHostPrivacyVersion } from "./host-privacy";

const text = (version: string) =>
  readFileSync(join(import.meta.dir, "../../content/legal/host-privacy", version, "en.mdx"), "utf8");

/** The retention table's row that starts with `label`. */
function row(body: string, label: string): string {
  const line = body.split("\n").find((l) => l.startsWith(`| ${label}`));
  if (!line) throw new Error(`No retention row "${label}"`);
  return line;
}

describe("Privacy notice for hosts: registry", () => {
  test("the current version has published text with the notice's title", () => {
    expect(currentHostPrivacyNotice().version).toBe(HOST_PRIVACY_VERSION);
    expect(text(HOST_PRIVACY_VERSION)).toContain(`export const title = "${HOST_PRIVACY_TITLE}"`);
  });

  test("versions are unique, dated and newest first; the id is the date", () => {
    const versions = HOST_PRIVACY_VERSIONS.map((v) => v.version);
    expect(new Set(versions).size).toBe(versions.length);
    for (const v of HOST_PRIVACY_VERSIONS) {
      expect(v.version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(v.effectiveFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(v.lastUpdated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const dates = HOST_PRIVACY_VERSIONS.map((v) => v.effectiveFrom);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(getHostPrivacyVersion("1999-01-01")).toBeUndefined();
  });
});

// Every period the notice states, read from the code that applies it, so the
// text cannot drift from what the jobs do. Each published version keeps
// stating them.
for (const version of ["2026-12-12", "2026-12-13", "2026-12-14", "2026-12-16", "2026-12-18", "2026-12-20", "2026-12-21", "2026-12-23", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-31"]) describe(`Privacy notice for hosts ${version} states what the code does`, () => {
  const body = text(version);
  const sessionHours = HOST_SESSION_EXPIRES_IN_SECONDS / 3600;

  test("sessions end after 24 hours without use and are deleted then", () => {
    expect(row(body, "Sign-in sessions")).toContain(`Deleted when they expire, after ${sessionHours} hours without use`);
    expect(body).toContain(`Sessions end after ${sessionHours} hours without use`);
    expect(body).toContain(`| Keep you signed in | ${sessionHours} hours without use |`);
  });

  test("invitations expire after 7 days and are deleted 30 days after they're accepted or expire", () => {
    expect(body).toContain(`It expires after ${INVITATION_EXPIRES_IN_SECONDS / 86400} days.`);
    expect(row(body, "Team invitations")).toContain(`| ${INVITATION_RETENTION_DAYS} days after they're accepted or expire |`);
  });

  test("the security log is kept 2 years and is what the job deletes", () => {
    const security = row(body, "Security log");
    expect(security).toContain(`| ${SECURITY_LOG_RETENTION_YEARS} years |`);
    expect(security).toContain("sign-ins with IP address and browser, team changes, payout account changes, opened guest details");
    // The security-setting changes (security.*) came with passkeys, in 2026-12-18.
    if (version >= "2026-12-18") {
      expect(security).toContain(
        "opened guest details, changes to security settings (passkey resets, new backup codes, the team's passkey setting)",
      );
    }
    expect([...SECURITY_LOG_ACTIONS]).toEqual(["auth.%", "member.%", "payout.%", "security.%", "booking.glass-broken"]);
  });

  test("messages, review reports and support conversations", () => {
    expect(row(body, "Messages with guests")).toContain(
      `| ${DEFAULT_MESSAGE_RETENTION_DAYS} days after the last message in the conversation, then the text and your name on it are removed |`,
    );
    expect(row(body, "Reports about reviews")).toContain(
      `| ${MODERATION_RECORD_RETENTION_MONTHS} months after the decision; a report nobody decided on, ${MODERATION_RECORD_RETENTION_MONTHS} months after it was made |`,
    );
    expect(row(body, "Support conversations")).toContain(
      `| ${SUPPORT_CONVERSATION_RETENTION_YEARS} years after the last message |`,
    );
  });

  test("the support assistant's own records", () => {
    expect(row(body, "The AI assistant's working copy")).toContain(`| ${SUPPORT_CONTEXT_RETENTION_HOURS} hours |`);
    expect(row(body, "Records of the AI assistant's use")).toContain(`| ${SUPPORT_BOT_RECORD_RETENTION_DAYS} days |`);
  });

  test("consent records", () => {
    expect(row(body, "Consent records")).toContain(`| ${CONSENT_RETENTION_YEARS} years |`);
  });

  test("agreement evidence and company data: while the agreement runs, then 7 years; nothing deletes it earlier", () => {
    expect(row(body, "Acceptances of the Host Agreement")).toContain("| As long as the agreement runs, then 7 years |");
  });

});

describe("Privacy notice for hosts 2026-12-12 stated only what was built then", () => {
  const body = text("2026-12-12");

  test("no Tirreno, no tax number, no emailed signing link or agreement copy", () => {
    expect(body).not.toMatch(/Tirreno/i);
    expect(body).not.toMatch(/RSIN|tax number/);
    expect(body).not.toContain("link we email");
    expect(body).not.toContain("legal@openbookings.co");
    // The onboarding answers stayed with the account then (host_onboarding).
    expect(row(body, "Your answers while setting up a hotel")).toContain("| Until your account is deleted |");
  });
});

// What the redesigned host onboarding added: the tax number for DAC7, the
// hotel's room count and phone for guests, someone else accepting through a
// link, the emailed copy, and deleting the answers when setup finishes.
for (const version of ["2026-12-13", "2026-12-14", "2026-12-16", "2026-12-18", "2026-12-20", "2026-12-21", "2026-12-23", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-31"]) describe(`Privacy notice for hosts ${version} states what onboarding keeps`, () => {
  const body = text(version);

  test("the tax identification number and registered address, for DAC7", () => {
    if (version === "2026-12-13") {
      expect(body).toContain("tax identification number (the RSIN, for a Dutch company), registered address");
    }
    expect(body).toContain("tax identification number");
    expect(body).toContain("registered address");
    expect(body).toContain("DAC7");
  });

  test("the VAT number is checked with VIES, the European Commission's service", () => {
    expect(body).toContain("We check the VAT number with the European Commission's VIES service when you enter it");
    expect(body).toContain("The European Commission (VIES) gets your hotel's VAT number");
  });

  test("the hotel's number of rooms and a phone number for guests", () => {
    expect(body).toContain(
      version === "2026-12-13"
        ? "Its name, address and number of rooms, and a phone number for guests."
        : "Its name, address and number of rooms, and an email address and phone number for guests.",
    );
  });

  test("the agreement acceptance keeps the email address and how it was given", () => {
    expect(body).toContain(
      "their full name, their job title, their email address and their IP address, and whether they accepted in the console or through a link we emailed",
    );
  });

  test("the copy and the request come from legal@, never tracked", () => {
    expect(body).toContain("It comes from legal@openbookings.co, without open or click tracking.");
    expect(body).toContain("both come from legal@openbookings.co and are never tracked");
  });

  test("a request for someone else to accept lasts SIGN_REQUEST_TTL_DAYS and is deleted when accepted or expired", () => {
    expect(body).toContain(`The link works for ${SIGN_REQUEST_TTL_DAYS} days from the last email we sent.`);
    expect(body).toContain("When they accept, we delete the request");
    expect(row(body, "Requests for someone else to accept the Host Agreement")).toContain(
      `| Until they accept, or until the link expires (${SIGN_REQUEST_TTL_DAYS} days after the last email), then deleted within a day |`,
    );
  });

  test("the answers are deleted when setup finishes (completeOnboarding deletes host_onboarding)", () => {
    expect(body).toContain("When setup finishes, we delete them.");
    expect(row(body, "Your answers while setting up a hotel")).toContain(
      "| Until setup finishes, then deleted; if you never finish, until your account is deleted |",
    );
  });

  test("hotels below the room minimum can tell support about themselves, and a person answers", () => {
    // openSmallHotelEnquiry hands these to the team with this code; Roy never answers.
    expect(HANDOFF_REASONS).toContain("small_hotel_enquiry");
    expect(body).toContain(`OpenBookings is for hotels with ${MIN_HOTEL_ROOMS} rooms or more, for now.`);
    expect(body).toContain("become a support conversation that a person answers, not Roy");
    expect(body).not.toContain("go to our support team by email");
    expect(row(body, `Enquiries from hotels with fewer than ${MIN_HOTEL_ROOMS} rooms`)).toContain(
      `| ${SUPPORT_CONVERSATION_RETENTION_YEARS} years after the last message in the conversation; the note that you asked, ${ENQUIRY_NOTE_RETENTION_YEARS} years after the enquiry |`,
    );
    // The note is the audit_log row sendSmallHotelEnquiry writes; the
    // host-retention job deletes it after that time.
    expect([...ENQUIRY_NOTE_ACTIONS]).toEqual([SMALL_HOTEL_ENQUIRY_ACTION]);
    expect(SMALL_HOTEL_ENQUIRY_ACTION).toBe("onboarding.small-hotel-enquiry");
  });

  test("still no Tirreno: it is not live", () => {
    expect(body).not.toMatch(/Tirreno/i);
  });
});

// The company step for every EU country (lib/onboarding/company-ids): the
// registration number under its local name, the TIN's country
// (org_profile.tin_country), a German company's register court
// (org_profile.registration_court), and the name and address VIES gives,
// kept with its answer (company.vies) and used to fill in the form.
describe("Privacy notice for hosts 2026-12-14 states what the EU company step keeps", () => {
  const body = text("2026-12-14");

  test("the registration number, the TIN and its country, and a German company's register court", () => {
    expect(body).toContain(
      "**The company.** Its legal name, registration number (the KvK number, for a Dutch company), VAT number, tax identification number and the country that issued it, for a German company the register court, registered address, and the email address invoices go to.",
    );
  });

  test("the name and address VIES gives are kept with its answer and fill in the form", () => {
    expect(body).toContain(
      "keep the answer: valid or not, the name and address VIES gives for the number, the VIES reference and the time. Where VIES gives a name and address, we use them to fill in the form, and you can change them.",
    );
  });

  test("guests see the hotel's contact details and the company's legal details", () => {
    expect(body).toContain(
      "Guests see these on the hotel's page, together with the company's legal name, address, registration number and VAT number",
    );
  });

  test("nothing else changed from 2026-12-13", () => {
    const changed = (b: string) =>
      b
        .split("\n")
        .filter((l) => !l.startsWith("**The company.**") && !l.startsWith("We check the VAT number") && !l.startsWith("**The hotel.**"));
    expect(changed(body)).toEqual(changed(text("2026-12-13")));
  });
});

// Support takes text only: the panel has no attach button and the server
// actions take no files (lib/support/actions.ts, server/service.ts).
describe("Privacy notice for hosts 2026-12-16 states that support takes no files", () => {
  const body = text("2026-12-16");

  test("Chatwoot gets your messages, not files you attach", () => {
    expect(body).toContain("our support inbox (Chatwoot) gets your name, email address and account ID, your messages, and some context");
    expect(body).not.toContain("files you attach");
    expect(row(body, "Support conversations")).toStartWith("| Support conversations: your messages and our replies |");
  });

  test("nothing else changed from 2026-12-14", () => {
    const changed = (b: string) =>
      b.split("\n").filter((l) => !l.startsWith("When you ask for help in the console") && !l.startsWith("| Support conversations"));
    expect(changed(body)).toEqual(changed(text("2026-12-14")));
  });
});

// Hosts sign in with a passkey or an email link; Google sign-in is gone, and
// backup codes are kept as hashes (packages/auth backup codes).
describe("Privacy notice for hosts 2026-12-18 states passkeys, backup codes and no Google", () => {
  const body = text("2026-12-18");

  test("no Google sign-in, no passkey tip", () => {
    expect(body).not.toContain("Google");
    expect(body).not.toContain("ob-passkey-nudge-dismissed");
  });

  test("backup codes are kept scrambled and never readable", () => {
    expect(body).toContain("backup codes");
    expect(body).toContain("stored scrambled, never readable");
    expect(body).toContain("and when you confirmed you saved them");
  });

  test("the sign-in sentence", () => {
    expect(body).toContain(
      "You sign in with a passkey, or with an email link if you don't have one yet. Every hotel always has at least one owner or general manager with a passkey. Risky actions ask you to confirm with your passkey.",
    );
  });

  test("older versions still mention Google (published text is never edited)", () => {
    expect(text("2026-12-16")).toContain("Google");
  });
});

// Who changed which price (price_changes, migration 0080), deleted by the
// host-retention job.
describe("Privacy notice for hosts 2026-12-20 states the price history", () => {
  const body = text("2026-12-20");

  test("who changed which price is kept as long as the job keeps it", () => {
    expect(row(body, "Price history: who changed which price, when, and what it was before")).toContain(
      `| ${PRICE_HISTORY_RETENTION_YEARS} years |`,
    );
    expect(body).toContain("Prices you change, with what they were before.");
  });

  test("nothing else changed from 2026-12-18", () => {
    const changed = (b: string) =>
      b.split("\n").filter((l) => !l.startsWith("| Price history") && !l.includes("Prices you change, with what they were before."));
    expect(changed(body)).toEqual(changed(text("2026-12-18")));
  });
});

// The cookie banner's buttons were renamed (components/CookieBanner.tsx).
describe("Privacy notice for hosts 2026-12-21 names the cookie banner's buttons", () => {
  const body = text("2026-12-21");

  test("the current version names both buttons as the banner shows them", () => {
    for (const label of Object.values(CONSENT_SITES.host.buttons)) {
      expect(text(HOST_PRIVACY_VERSION)).toContain(`<Choice label="${label}">`);
    }
  });

  test("nothing else changed from 2026-12-20", () => {
    const changed = (b: string) => b.split("\n").filter((l) => !l.includes("<Choice label="));
    expect(changed(body)).toEqual(changed(text("2026-12-20")));
  });
});

// The "Last used" tag on the sign-in card (packages/auth/src/last-sign-in.ts).
describe("Privacy notice for hosts 2026-12-23 lists the last sign-in cookie", () => {
  const lines = text("2026-12-23").split("\n");
  const isRow = (l: string) => l.includes(`\`${LAST_SIGN_IN_COOKIE}\``);

  test("as a preference, for as long as it lasts, without consent", () => {
    expect(LAST_SIGN_IN_DAYS).toBe(365);
    expect(lines.find(isRow)).toMatch(/^\| Preference \|.*\| 1 year \| No \|$/);
  });

  test("nothing else changed from 2026-12-21", () => {
    expect(lines.filter((l) => !isRow(l))).toEqual(text("2026-12-21").split("\n"));
  });
});

// email_suppressions (0081): written by Lettermint's webhook, which also
// deletes the row when the block is lifted.
describe("Privacy notice for hosts 2026-12-27 states the addresses we can't email", () => {
  const body = text("2026-12-27");
  const isNew = (l: string) => l.startsWith("| Addresses we can't email") || l.startsWith("If an email to you bounces");

  test("kept unreadable until the address works again; Lettermint keeps its own", () => {
    expect(row(body, "Addresses we can't email")).toContain("| Until they can receive email again |");
    expect(body).toContain("We store the address scrambled, not readable.");
    expect(body).toContain("Lettermint keeps its own record, also after your account is deleted");
  });

  test("nothing else changed from 2026-12-23", () => {
    const filled = (b: string) => b.split("\n").filter((l) => l !== "" && !isNew(l));
    expect(filled(body)).toEqual(filled(text("2026-12-23")));
  });
});

// support_bot_turns.tools_used (0082): the names of the tools, nothing else.
describe("Privacy notice for hosts 2026-12-28 states that Roy's lookups are recorded", () => {
  const body = text("2026-12-28");

  test("which lookups, never the text; nothing else changed from 2026-12-27", () => {
    expect(body).toContain("how it ended, which of its lookups it used (such as a booking or the help pages) and how much processing it took. That record holds none of the text.");
    expect(body.replace("how it ended, which of its lookups it used (such as a booking or the help pages) and", "how it ended and")).toBe(text("2026-12-27"));
  });
});

describe("Privacy notice for hosts 2026-12-29 leaves open who hosts the apps", () => {
  test("nothing else changed from 2026-12-28", () => {
    const before = text("2026-12-28").split("\n");
    const now = text("2026-12-29").split("\n");
    expect(now).toHaveLength(before.length);
    expect(now.filter((line, i) => line !== before[i])).toEqual([
      "| **[HOSTING]** | Data processed by the console while it runs | Application hosting | [HOSTING LOCATION] |",
    ]);
  });
});

// support_bot_turns.question_kinds, reply_tries and rejected_checks (0084): codes, nothing else.
describe("Privacy notice for hosts 2026-12-31 states what is recorded about Roy's answers", () => {
  test("the newest version is 2026-12-31 and the current one", () => {
    expect(HOST_PRIVACY_VERSIONS[0]?.version).toBe("2026-12-31");
    expect(HOST_PRIVACY_VERSION).toBe("2026-12-31");
  });

  test("the kind of question and the corrections; nothing else changed from 2026-12-29", () => {
    const body = text("2026-12-31");
    const kind = "what kind of question it was (such as a refund or how something works), ";
    const corrected = ", how often its answer was corrected before sending and by which check, and how much processing it took. That record holds none of the text.";
    expect(body).toContain(kind);
    expect(body).toContain(corrected);
    expect(body.replace(kind, "").replace(corrected, " and how much processing it took. That record holds none of the text.")).toBe(text("2026-12-29"));
  });
});
