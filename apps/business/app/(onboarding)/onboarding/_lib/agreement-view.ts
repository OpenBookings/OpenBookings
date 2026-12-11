/**
 * The agreement step and the signer's page: which part of the Host Agreement
 * each tab shows, how an acceptance time reads, and what the signer is told
 * when accepting fails. Pure.
 */

export type AgreementTab = "payments" | "cancellation" | "data" | "all";

/** The tabs over the text: the three parts hosts check, then everything. */
export const AGREEMENT_TABS: readonly { value: AgreementTab; label: string; section: string | null }[] = [
  { value: "payments", label: "Payments", section: "payments" },
  { value: "cancellation", label: "Cancellation", section: "annex-b" },
  { value: "data", label: "Data", section: "annex-a" },
  { value: "all", label: "All sections", section: null },
];

/** Whether the text's `<Section id>` shows under `tab`. */
export function sectionShown(tab: AgreementTab, sectionId: string): boolean {
  const section = AGREEMENT_TABS.find((t) => t.value === tab)?.section ?? null;
  return section === null || section === sectionId;
}

const WHEN = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

/** "11 Dec 2026, 14:32 UTC": the same clock as the emailed copy, and the same on server and browser. */
export function formatAcceptedAt(iso: string): string {
  const parts = Object.fromEntries(WHEN.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute} UTC`;
}

const LINK_DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

/** "25 December": until when a sign link works. */
export function formatLinkExpiry(iso: string): string {
  return LINK_DATE.format(new Date(iso));
}

export type SignerFailure =
  | "expired"
  | "outdated"
  | "company-changed"
  | "already-accepted"
  | "unavailable"
  | "not-authorised";

/** What the signer reads when acceptAsSigner refuses. Never says more than the link already showed. */
export function signerErrorMessage(reason: SignerFailure, who: { hostName: string; company: string }): string {
  switch (reason) {
    case "expired":
      return `This link has expired. Ask ${who.hostName} to send a new one.`;
    case "outdated":
      return `There is a newer version of the Host Agreement. Ask ${who.hostName} to send a new link.`;
    case "company-changed":
      return `The company's details changed since this link was sent. Ask ${who.hostName} to send a new link.`;
    case "already-accepted":
      return `The Host Agreement for ${who.company} is already accepted. There's nothing more to do.`;
    case "unavailable":
      return "The Host Agreement can't be accepted right now. Try again in a little while.";
    case "not-authorised":
      // "Leeuw B.V." already ends the sentence.
      return `Confirm that you're authorised to sign for ${who.company}${who.company.endsWith(".") ? "" : "."}`;
  }
}
