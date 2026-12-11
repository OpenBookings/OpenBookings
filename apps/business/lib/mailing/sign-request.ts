import { escapeHtml, getEmailClient, loadTemplate, sender } from "@openbookings/mailing";
import { HOST_AGREEMENT_TITLE } from "@openbookings/authz/host-agreement";
import { HOST_PRIVACY_PATH, HOST_PRIVACY_TITLE } from "@openbookings/authz/host-privacy";

const APP_URL = (process.env.NEXT_PUBLIC_BUSINESS_URL || "https://business.openbookings.co").replace(/\/$/, "");

/** Where the person asked to accept opens the agreement. No account or sign-in needed: the token is the key. */
export function signRequestUrl(token: string, appUrl: string = APP_URL): string {
  return `${appUrl}/sign/${encodeURIComponent(token)}`;
}

const expiry = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export type SignRequestMail = {
  token: string;
  /** The host who asked: their name and email address. */
  hostName: string;
  hostEmail: string;
  legalCompanyName: string;
  signerName: string;
  expiresAt: Date;
};

const privacyLink = (appUrl: string) =>
  `What we keep about you, and why: <a href="${escapeHtml(`${appUrl}${HOST_PRIVACY_PATH}`)}" style="color:#AAAAAA;text-decoration:underline;">${HOST_PRIVACY_TITLE}</a>.`;

/**
 * The request to accept the Host Agreement on the company's behalf (Q3).
 * Pure. Every value a person typed is escaped.
 */
export function renderSignRequest(mail: SignRequestMail, appUrl: string = APP_URL): { subject: string; html: string } {
  const company = escapeHtml(mail.legalCompanyName);
  const host = escapeHtml(mail.hostName || mail.hostEmail);
  const subject = `Accept the ${HOST_AGREEMENT_TITLE} for ${mail.legalCompanyName}`;
  const html = loadTemplate(
    "account-action",
    {
      subject,
      preheader: `${mail.hostName || mail.hostEmail} asked you to accept it on OpenBookings.`,
      eyebrow: HOST_AGREEMENT_TITLE,
      headline: `Accept the ${HOST_AGREEMENT_TITLE} for ${company}`,
      body: `${host} (${escapeHtml(mail.hostEmail)}) is setting up <strong>${company}</strong> on OpenBookings and asked you, ${escapeHtml(mail.signerName)}, to accept the ${HOST_AGREEMENT_TITLE} on the company's behalf. Accepting makes it binding on the company. Read it first: the link opens the full text.`,
      details: "",
      ctaUrl: signRequestUrl(mail.token, appUrl),
      ctaLabel: "Read and accept",
      // The signer has no account: this is where they learn what we keep (GDPR art. 14).
      footnote: `The link works until ${expiry.format(mail.expiresAt)} and only for you; don't forward it. Not expecting this? Ignore it and nothing happens. ${privacyLink(appUrl)}`,
    },
    { htmlSlots: ["headline", "body", "footnote"] },
  );
  return { subject, html };
}

/** The short notice to the host that the person they asked accepted. Pure. */
export function renderSignAccepted(
  input: { signerName: string; legalCompanyName: string },
  appUrl: string = APP_URL,
): { subject: string; html: string } {
  const subject = `${input.signerName} accepted the ${HOST_AGREEMENT_TITLE}`;
  const html = loadTemplate(
    "account-action",
    {
      subject,
      preheader: `For ${input.legalCompanyName}. A copy of the record is in a separate email.`,
      eyebrow: HOST_AGREEMENT_TITLE,
      headline: `${escapeHtml(input.signerName)} accepted`,
      body: `${escapeHtml(input.signerName)} accepted the ${HOST_AGREEMENT_TITLE} for <strong>${escapeHtml(input.legalCompanyName)}</strong>. The record and the full text are in a separate email. You can finish setting up.`,
      details: "",
      ctaUrl: `${appUrl}/onboarding`,
      ctaLabel: "Continue setting up",
      footnote: privacyLink(appUrl),
    },
    { htmlSlots: ["headline", "body", "footnote"] },
  );
  return { subject, html };
}

/** Send one of the above, from legal@ and untracked: it is about a contract, not marketing. */
export async function sendLegalMail(
  to: string,
  mail: { subject: string; html: string },
  getClient: typeof getEmailClient = getEmailClient,
): Promise<void> {
  await getClient().from(sender("legal")).to(to).subject(mail.subject).html(mail.html).send();
}
