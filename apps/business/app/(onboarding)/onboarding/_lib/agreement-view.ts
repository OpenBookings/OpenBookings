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

/** The page was open while a version was announced, withdrawn or took effect; it shows the right one again. */
export const OUTDATED_MESSAGE = "The Host Agreement changed while this page was open. Read it again before you accept.";

/** What the signer reads when acceptAsSigner refuses. Never says more than the link already showed. */
export function signerErrorMessage(reason: SignerFailure, who: { hostName: string; company: string }): string {
  switch (reason) {
    case "expired":
      return `This link has expired. Ask ${who.hostName} to send a new one.`;
    case "outdated":
      return OUTDATED_MESSAGE;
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

export type AgreementAccepted = { version: string; signedAt: string; by: string };
export type AgreementRequest = { signerName: string; signerRole: string; signerEmail: string; expiresAt: string };

/** The agreement step's state: accepted (by whom), or someone asked (who), or neither. */
export type AgreementState = { accepted: AgreementAccepted | null; request: AgreementRequest | null };

/** What the server says, and which version it is about. */
type ServerState = AgreementState & { docId: string };

/** A change the host made on the page, and the server's state it was made on. */
export type AgreementChange = AgreementState & { basis: string };

const stateKey = (state: ServerState) => JSON.stringify([state.docId, state.accepted, state.request]);

/** Record the host's change (`next`) made while the server said `server`. */
export function localAgreementState(server: ServerState, next: AgreementState): AgreementChange {
  return { accepted: next.accepted, request: next.request, basis: stateKey(server) };
}

/**
 * What the step shows. The server's state comes in as props and changes on
 * every router.refresh() (polling notices the signer accepted, or the host's
 * own action refreshes); the host's own change shows only until then, so the
 * page never keeps saying "Waiting" after the other person signed.
 */
export function shownAgreementState(server: ServerState, change: AgreementChange | null): AgreementState {
  if (!change || change.basis !== stateKey(server)) return server;
  return { accepted: change.accepted, request: change.request };
}
