import { BRAND_NAME, SELF_HOSTED } from "@openbookings/site-config";
import { composeMail, Facts, getEmailClient, MailLink, Para, sender, Small, type ActionMail } from "@openbookings/mailing";
import { HOST_AGREEMENT_TITLE, hostAgreementVersionPath } from "@openbookings/authz/host-agreement";
import { HOST_PRIVACY_PATH, HOST_PRIVACY_TITLE } from "@openbookings/authz/host-privacy";
import type { LegalSignatureRecord } from "@/app/(onboarding)/onboarding/_lib/host-agreement";
import { getHostAgreementVersion } from "@/lib/legal/host-agreement";

const APP_URL = (process.env.NEXT_PUBLIC_BUSINESS_URL || "https://business.openbookings.co").replace(/\/$/, "");

const when = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

/** "11 Dec 2026, 14:32 UTC". */
export function formatAcceptedAt(iso: string): string {
  const part = Object.fromEntries(when.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${part.day} ${part.month} ${part.year}, ${part.hour}:${part.minute} UTC`;
}

export type AgreementCopyAttachment = { filename: string; content: string; contentType: string };

/** The accepted record, as the copy needs it. */
export type AgreementCopyRecord = Required<Pick<LegalSignatureRecord, "signedAt" | "signerIp" | "version">> &
  Pick<LegalSignatureRecord, "signerName" | "signerRole" | "signerEmail" | "signedVia" | "documentUrl">;

/**
 * The email that goes with an accepted Host Agreement: the record (version,
 * when in UTC, by whom, in what role, for which company, how, from which IP)
 * and the full text of that version as an HTML attachment. On a self-hosted
 * site the text is the operator's, so the email links to it (`copyHtml` null).
 * Sends nothing.
 */
export async function renderAgreementCopy(
  input: { record: AgreementCopyRecord; legalCompanyName: string; copyHtml: string | null },
  appUrl: string = APP_URL,
): Promise<ActionMail & { attachment: AgreementCopyAttachment | null }> {
  const { record, legalCompanyName } = input;
  const version = record.version;
  const by = [record.signerName, record.signerRole].filter(Boolean).join(", ");
  const filename = `host-agreement-v${version}.html`;
  const viaLink = record.signedVia === "link";

  const mail = await composeMail({
    subject: `Your copy of the ${HOST_AGREEMENT_TITLE} ${version} for ${legalCompanyName}`,
    preheader: `Version ${version}, accepted ${formatAcceptedAt(record.signedAt)}.`,
    headline: "agreement-copy",
    facts: [
      <>
        {HOST_AGREEMENT_TITLE} {version} for <strong>{legalCompanyName}</strong>
      </>,
    ],
    // The signer through a link has no account, so the portal page is no use to them.
    button: !input.copyHtml && record.documentUrl
      ? { href: record.documentUrl, label: `Read the ${HOST_AGREEMENT_TITLE}` }
      : viaLink
      ? { href: `${appUrl}${HOST_PRIVACY_PATH}`, label: "What we keep about you" }
      : { href: `${appUrl}${hostAgreementVersionPath(version)}`, label: "Read it in the portal" },
    details: (
      <>
        <Facts
          rows={[
            ["Agreement", `${HOST_AGREEMENT_TITLE}, version ${version}`],
            ["Company", legalCompanyName],
            ["Accepted by", record.signerEmail ? `${by} (${record.signerEmail})` : by],
            ["When", formatAcceptedAt(record.signedAt)],
            ["How", viaLink ? "Through a personal link the host sent" : `In the ${BRAND_NAME} business portal`],
            ["IP address", record.signerIp],
          ]}
        />
        <Para>{input.copyHtml ? `The full text of that version is attached (${filename}). ` : ""}Keep this email with your records.</Para>
        <Small>{"Didn't accept this? Reply to this email."}</Small>
        <Small>
          What we keep about you, and why: <MailLink href={`${appUrl}${HOST_PRIVACY_PATH}`}>{HOST_PRIVACY_TITLE}</MailLink>
        </Small>
      </>
    ),
  });

  return {
    ...mail,
    attachment: input.copyHtml
      ? { filename, content: Buffer.from(input.copyHtml, "utf8").toString("base64"), contentType: "text/html" }
      : null,
  };
}

/** The stored copy of a version's text, or null when the version has none. */
async function loadCopyHtml(version: string): Promise<string | null> {
  const entry = getHostAgreementVersion(version);
  if (!entry?.loadCopy) return null;
  return (await entry.loadCopy()).default.html;
}

/**
 * Email the record and the accepted text to each address. From `legal@`, and
 * never tracked (no pixel, no link rewriting): it is a record, like security
 * mail. Never throws: the acceptance stands whatever happens to the email, so
 * a failure is logged and reported as false.
 */
export async function sendAgreementCopy(
  input: { record: AgreementCopyRecord; legalCompanyName: string; to: string[] },
  deps: {
    getClient?: typeof getEmailClient;
    loadCopy?: (version: string) => Promise<string | null>;
    log?: (message: string, detail: unknown) => void;
  } = {},
): Promise<boolean> {
  const log = deps.log ?? ((message, detail) => console.error(message, detail));
  try {
    const copyHtml = SELF_HOSTED ? null : await (deps.loadCopy ?? loadCopyHtml)(input.record.version);
    if (!copyHtml && !SELF_HOSTED) throw new Error(`Host Agreement ${input.record.version} has no copy to attach`);
    const { subject, html, attachment } = await renderAgreementCopy({ ...input, copyHtml });
    const recipients = [...new Set(input.to.map((a) => a.trim().toLowerCase()).filter(Boolean))];
    const results = await Promise.allSettled(
      recipients.map((to) => {
        const message = (deps.getClient ?? getEmailClient)().from(sender("legal")).to(to).subject(subject).html(html);
        return (attachment ? message.attach(attachment) : message).send();
      }),
    );
    const failed = results.filter((r) => r.status === "rejected");
    if (failed.length > 0) {
      log("[host-agreement] copy email failed", { failed: failed.length, of: recipients.length });
      return false;
    }
    return true;
  } catch (error) {
    log("[host-agreement] copy email failed", error instanceof Error ? error.message : error);
    return false;
  }
}
