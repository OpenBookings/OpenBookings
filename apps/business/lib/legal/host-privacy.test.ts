import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CONSENT_RETENTION_YEARS,
  INVITATION_RETENTION_DAYS,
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
// text cannot drift from what the jobs do.
describe("Privacy notice for hosts 2026-12-12 states what the code does", () => {
  const body = text("2026-12-12");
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
    expect([...SECURITY_LOG_ACTIONS]).toEqual(["auth.%", "member.%", "payout.%", "booking.glass-broken"]);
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

  test("states only what is built: no Tirreno, no tax number, no emailed signing link or agreement copy", () => {
    expect(body).not.toMatch(/Tirreno/i);
    expect(body).not.toMatch(/RSIN|tax number/);
    expect(body).not.toContain("link we email");
    expect(body).not.toContain("legal@openbookings.co");
    // The onboarding answers stay with the account today (host_onboarding).
    expect(row(body, "Your answers while setting up a hotel")).toContain("| Until your account is deleted |");
  });
});
