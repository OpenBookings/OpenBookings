import { composeMail, Facts, getEmailClient, MailLink, Para, sender, Small, type ActionMail } from "@openbookings/mailing";
import { HOST_AGREEMENT_TITLE, hostAgreementVersionPath } from "@openbookings/authz/host-agreement";
import { getPool } from "@openbookings/db";
import { byVersion, legalSource, legalTexts } from "@openbookings/legal";
import { legalPdf } from "@openbookings/legal/pdf";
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

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Amsterdam" });

/** "11 Dec 2026, 14:32 UTC". */
export function formatAcceptedAt(iso: string): string {
  const part = Object.fromEntries(when.formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${part.day} ${part.month} ${part.year}, ${part.hour}:${part.minute} UTC`;
}

export type AgreementCopyAttachment = { filename: string; content: string; contentType: string };

/** The accepted record, as the copy needs it. */
export type AgreementCopyRecord = Required<Pick<LegalSignatureRecord, "signedAt" | "signerIp" | "version">> &
  Pick<LegalSignatureRecord, "signerName" | "signerRole" | "signerEmail" | "signedVia" | "effectiveAt">;

/**
 * The email that goes with an accepted Host Agreement: the record (version,
 * when in UTC, by whom, in what role, for which company, how, from which IP)
 * and the full text of that version attached. Sends nothing.
 */
export async function renderAgreementCopy(
  input: { record: AgreementCopyRecord; legalCompanyName: string; attachment: AgreementCopyAttachment },
  appUrl: string = APP_URL,
): Promise<ActionMail> {
  const { record, legalCompanyName, attachment } = input;
  const version = record.version;
  const by = [record.signerName, record.signerRole].filter(Boolean).join(", ");
  const viaLink = record.signedVia === "link";

  return composeMail({
    subject: `Your copy of the ${HOST_AGREEMENT_TITLE} ${version} for ${legalCompanyName}`,
    preheader: `Version ${version}, accepted ${formatAcceptedAt(record.signedAt)}.`,
    headline: "agreement-copy",
    facts: [
      <>
        {HOST_AGREEMENT_TITLE} {version} for <strong>{legalCompanyName}</strong>
      </>,
    ],
    // The signer through a link has no account, so the portal page is no use to them.
    button: viaLink
      ? { href: `${appUrl}${HOST_PRIVACY_PATH}`, label: "What we keep about you" }
      : { href: `${appUrl}${hostAgreementVersionPath(version)}`, label: "Read it in the portal" },
    details: (
      <>
        <Facts
          rows={[
            ["Agreement", `${HOST_AGREEMENT_TITLE}, version ${version}`],
            ...(record.effectiveAt ? [["Takes effect", DAY.format(new Date(record.effectiveAt))] as [string, string]] : []),
            ["Company", legalCompanyName],
            ["Accepted by", record.signerEmail ? `${by} (${record.signerEmail})` : by],
            ["When", formatAcceptedAt(record.signedAt)],
            ["How", viaLink ? "Through a personal link the host sent" : "In the OpenBookings business portal"],
            ["IP address", record.signerIp],
          ]}
        />
        <Para>The full text of that version is attached ({attachment.filename}). Keep this email with your records.</Para>
        <Small>{"Didn't accept this? Reply to this email."}</Small>
        <Small>
          What we keep about you, and why: <MailLink href={`${appUrl}${HOST_PRIVACY_PATH}`}>{HOST_PRIVACY_TITLE}</MailLink>
        </Small>
      </>
    ),
  });

}

/** The text of a version as the copy attaches it, or null when there is none. */
async function loadAttachment(version: string): Promise<AgreementCopyAttachment | null> {
  const filename = `host-agreement-v${version}`;
  if (legalSource("host-agreement") === "db") {
    const db = getPool();
    const [{ effectiveAt }, [text]] = await Promise.all([byVersion(db, "host-agreement", version), legalTexts(db, "host-agreement", version)]);
    const pdf = await legalPdf({ title: text!.title, version, effectiveAt, markdown: text!.markdown });
    return { filename: `${filename}.pdf`, content: Buffer.from(pdf).toString("base64"), contentType: "application/pdf" };
  }
  const html = (await getHostAgreementVersion(version)?.loadCopy?.())?.default.html;
  return html ? { filename: `${filename}.html`, content: Buffer.from(html, "utf8").toString("base64"), contentType: "text/html" } : null;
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
    load?: (version: string) => Promise<AgreementCopyAttachment | null>;
    log?: (message: string, detail: unknown) => void;
  } = {},
): Promise<boolean> {
  const log = deps.log ?? ((message, detail) => console.error(message, detail));
  try {
    const attachment = await (deps.load ?? loadAttachment)(input.record.version);
    if (!attachment) throw new Error(`Host Agreement ${input.record.version} has no copy to attach`);
    const { subject, html } = await renderAgreementCopy({ ...input, attachment });
    const recipients = [...new Set(input.to.map((a) => a.trim().toLowerCase()).filter(Boolean))];
    const results = await Promise.allSettled(
      recipients.map((to) =>
        (deps.getClient ?? getEmailClient)()
          .from(sender("legal"))
          .to(to)
          .subject(subject)
          .html(html)
          .attach(attachment)
          .send(),
      ),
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
