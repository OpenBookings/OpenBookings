import { BRAND_NAME } from "@openbookings/site-config";
import { composeMail, getEmailClient, MailLink, Para, sender, Small, type ActionMail } from "@openbookings/mailing";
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

const privacyLink = (appUrl: string) => (
  <Small>
    What we keep about you, and why: <MailLink href={`${appUrl}${HOST_PRIVACY_PATH}`}>{HOST_PRIVACY_TITLE}</MailLink>
  </Small>
);

/** The request to accept the Host Agreement on the company's behalf (Q3). Sends nothing. */
export function renderSignRequest(mail: SignRequestMail, appUrl: string = APP_URL): Promise<ActionMail> {
  const host = mail.hostName ? `${mail.hostName} (${mail.hostEmail})` : mail.hostEmail;
  return composeMail({
    subject: `Accept the ${HOST_AGREEMENT_TITLE} for ${mail.legalCompanyName}`,
    preheader: `${mail.hostName || mail.hostEmail} asked you to accept it on ${BRAND_NAME}.`,
    headline: "agreement-request",
    facts: [
      <>
        The {BRAND_NAME} {HOST_AGREEMENT_TITLE} for <strong>{mail.legalCompanyName}</strong>
      </>,
    ],
    button: { href: signRequestUrl(mail.token, appUrl), label: "Read and accept" },
    details: (
      <>
        <Para>
          {`${host} asked you, ${mail.signerName}, to accept it on the company's behalf. Accepting makes it binding on the company. Read it first: the link opens the full text.`}
        </Para>
        <Small>
          {`The link works until ${expiry.format(mail.expiresAt)} and only for you; don't forward it. Not expecting this? Ignore it and nothing happens.`}
        </Small>
        {/* The signer has no account: this is where they learn what we keep (GDPR art. 14). */}
        {privacyLink(appUrl)}
      </>
    ),
  });
}

/** The short notice to the host that the person they asked accepted. Sends nothing. */
export function renderSignAccepted(
  input: { signerName: string; legalCompanyName: string },
  appUrl: string = APP_URL,
): Promise<ActionMail> {
  return composeMail({
    subject: `${input.signerName} accepted the ${HOST_AGREEMENT_TITLE}`,
    preheader: `For ${input.legalCompanyName}. A copy of the record is in a separate email.`,
    headline: "agreement-accepted",
    facts: [
      <>
        <strong>{input.signerName}</strong> accepted the {HOST_AGREEMENT_TITLE} for <strong>{input.legalCompanyName}</strong>
      </>,
    ],
    button: { href: `${appUrl}/onboarding`, label: "Continue setting up" },
    details: (
      <>
        <Para>The record and the full text are in a separate email.</Para>
        {privacyLink(appUrl)}
      </>
    ),
  });
}

/** Send one of the above, from legal@ and untracked: it is about a contract, not marketing. */
export async function sendLegalMail(
  to: string,
  mail: Promise<ActionMail>,
  getClient: typeof getEmailClient = getEmailClient,
): Promise<void> {
  const { subject, html } = await mail;
  await getClient().from(sender("legal")).to(to).subject(subject).html(html).send();
}
