import { escapeHtml, getEmailClient, loadTemplate, sender } from "@openbookings/mailing";
import { HOST_AGREEMENT_TITLE, hostAgreementVersionPath } from "@openbookings/authz/host-agreement";
import { HOST_PRIVACY_PATH, HOST_PRIVACY_TITLE } from "@openbookings/authz/host-privacy";
import type { LegalSignatureRecord } from "@/app/(onboarding)/onboarding/_lib/host-agreement";
import { getHostAgreementVersion } from "@/lib/legal/host-agreement";

const APP_URL = (process.env.NEXT_PUBLIC_BUSINESS_URL || "https://business.openbookings.co").replace(/\/$/, "");

const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI','Helvetica Neue',Arial,sans-serif";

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

function detailRow(label: string, value: string): string {
  return `<tr><td style="padding:10px 12px 10px 0;width:96px;vertical-align:top;font-family:${SANS};font-size:10px;font-weight:500;letter-spacing:0.08em;text-transform:uppercase;color:#555555;line-height:20px;">${escapeHtml(label)}</td><td style="padding:10px 0;vertical-align:top;font-family:${SANS};font-size:14px;color:#DDDDDD;line-height:20px;">${escapeHtml(value)}</td></tr>`;
}

export type AgreementCopyAttachment = { filename: string; content: string; contentType: string };

/** The accepted record, as the copy needs it. */
export type AgreementCopyRecord = Required<Pick<LegalSignatureRecord, "signedAt" | "signerIp" | "version">> &
  Pick<LegalSignatureRecord, "signerName" | "signerRole" | "signerEmail" | "signedVia">;

/**
 * The email that goes with an accepted Host Agreement: the record (version,
 * when in UTC, by whom, in what role, for which company, how, from which IP)
 * and the full text of that version as an HTML attachment. Pure. Every value
 * that came from a person is escaped.
 */
export function renderAgreementCopy(
  input: { record: AgreementCopyRecord; legalCompanyName: string; copyHtml: string },
  appUrl: string = APP_URL,
): { subject: string; html: string; attachment: AgreementCopyAttachment } {
  const { record, legalCompanyName } = input;
  const version = record.version;
  const by = [record.signerName, record.signerRole].filter(Boolean).join(", ");
  const subject = `Your copy of the ${HOST_AGREEMENT_TITLE} ${version} for ${legalCompanyName}`;
  const filename = `host-agreement-v${version}.html`;
  const viaLink = record.signedVia === "link";

  const rows = [
    detailRow("Agreement", `${HOST_AGREEMENT_TITLE}, version ${version}`),
    detailRow("Company", legalCompanyName),
    detailRow("Accepted by", record.signerEmail ? `${by} (${record.signerEmail})` : by),
    detailRow("When", formatAcceptedAt(record.signedAt)),
    detailRow("How", viaLink ? "Through a personal link the host sent" : "In the OpenBookings business portal"),
    detailRow("IP address", record.signerIp),
  ];
  const details = `<table width="100%" cellspacing="0" cellpadding="0" border="0" role="presentation" style="margin:0 0 32px;background-color:#111111;border:1px solid rgba(255,255,255,0.06);border-radius:6px;"><tr><td style="padding:6px 18px;"><table width="100%" cellspacing="0" cellpadding="0" border="0" role="presentation">${rows.join("")}</table></td></tr></table>`;

  const company = escapeHtml(legalCompanyName);
  const html = loadTemplate(
    "account-action",
    {
      subject,
      preheader: `Version ${version}, accepted ${formatAcceptedAt(record.signedAt)}.`,
      eyebrow: HOST_AGREEMENT_TITLE,
      headline: `Accepted for ${company}`,
      body: `This is your record of accepting the ${HOST_AGREEMENT_TITLE} version ${escapeHtml(version)} for <strong>${company}</strong>. The full text of that version is attached (${escapeHtml(filename)}). Keep this email with your records.`,
      details,
      // The signer through a link has no account, so the portal page is no use to them.
      ctaUrl: viaLink ? `${appUrl}${HOST_PRIVACY_PATH}` : `${appUrl}${hostAgreementVersionPath(version)}`,
      ctaLabel: viaLink ? "What we keep about you" : "Read it in the portal",
      footnote: `Didn't accept this? Reply to this email. What we keep about you, and why: <a href="${escapeHtml(`${appUrl}${HOST_PRIVACY_PATH}`)}" style="color:#AAAAAA;text-decoration:underline;">${HOST_PRIVACY_TITLE}</a>.`,
    },
    { htmlSlots: ["headline", "body", "details", "footnote"] },
  );

  return {
    subject,
    html,
    attachment: { filename, content: Buffer.from(input.copyHtml, "utf8").toString("base64"), contentType: "text/html" },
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
    const copyHtml = await (deps.loadCopy ?? loadCopyHtml)(input.record.version);
    if (!copyHtml) throw new Error(`Host Agreement ${input.record.version} has no copy to attach`);
    const { subject, html, attachment } = renderAgreementCopy({ ...input, copyHtml });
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
