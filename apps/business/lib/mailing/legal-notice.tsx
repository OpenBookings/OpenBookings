import { Fragment } from "react";
import { LEGAL_DOCUMENT_LABELS, type LegalDocument } from "@openbookings/legal";
import { NoticeRefusedError, type Notice, type NoticeVersion } from "@openbookings/legal/admin";
import { legalPdf } from "@openbookings/legal/pdf";
import { effectiveMoment } from "@openbookings/legal/ui";
import { composeMail, ConflictError, getEmailClient, Heading, MailLink, Para, sender, ValidationError, type ActionMail } from "@openbookings/mailing";

type Urls = { web: string; business: string };

const APP_URLS: Urls = {
  web: (process.env.NEXT_PUBLIC_WEB_URL || "https://www.openbookings.co").replace(/\/$/, ""),
  business: (process.env.NEXT_PUBLIC_BUSINESS_URL || "https://business.openbookings.co").replace(/\/$/, ""),
};
const LEGAL_EMAIL = "legal@openbookings.co";

const pageOf = ({ document, version }: NoticeVersion, urls: Urls) =>
  document.startsWith("host-") ? `${urls.business}/legal/${document}/v/${version}` : `${urls.web}/legal/en/${document}/v/${version}`;
const fileOf = ({ document, version }: NoticeVersion) => `${document}-${version}.pdf`;

/** What each text says someone can do about a change, before it takes effect. */
const RIGHTS: Partial<Record<LegalDocument, string>> = {
  // Host Agreement 11.2.
  "host-agreement": `You can end the agreement before that date: email ${LEGAL_EMAIL}.`,
  // Terms 16.
  terms: "Bookings you already made keep the Terms they were made under. If you don't agree, you can delete your account before that date.",
};

/** The email about a change to our legal texts. Sends nothing. `attachments`: the names of the files that go with it. */
export async function renderLegalNotice(notice: Notice, urls: Urls = APP_URLS): Promise<ActionMail & { attachments: string[] }> {
  const { event, changeType, explanation, effectiveAt, versions } = notice;
  const names = new Intl.ListFormat("en").format(versions.map((v) => LEGAL_DOCUMENT_LABELS[v.document]));
  const moment = effectiveMoment(effectiveAt, "en");
  const day = moment.split(",")[0]!;

  if (event === "withdrawn") {
    const mail = await composeMail({
      subject: `The changes to our ${names} are off`,
      preheader: "The version you have now stays in force.",
      headline: "terms-unchanged",
      facts: [<>The changes to our {names} won&apos;t take effect.</>, "The version you have now stays in force."],
    });
    return { ...mail, attachments: [] };
  }

  const mail = await composeMail({
    subject: event === "postponed" ? `New date for the changes to our ${names}: ${day}` : `Changes to our ${names} from ${day}`,
    preheader: `They take effect on ${moment}.`,
    headline: "terms-changing",
    facts: [names, <>{event === "postponed" ? "New date" : "From"}: {moment}</>],
    button: { href: pageOf(versions[0]!, urls), label: "Read the new version" },
    details: (
      <>
        {changeType === "urgent" && explanation && (
          <>
            <Heading>Why so soon</Heading>
            <Para>{explanation}</Para>
          </>
        )}
        {versions.map((v) => (
          <Fragment key={v.document}>
            <Heading>{LEGAL_DOCUMENT_LABELS[v.document]}</Heading>
            {(v.summary ?? "").split("\n").filter((line) => line.trim()).map((line, i) => (
              <Para key={i}>{line}</Para>
            ))}
            {RIGHTS[v.document] && <Para>{RIGHTS[v.document]}</Para>}
            <Para>
              <MailLink href={pageOf(v, urls)}>Version {v.version}</MailLink>, also attached.
            </Para>
          </Fragment>
        ))}
      </>
    ),
  });
  return { ...mail, attachments: versions.map(fileOf) };
}

/**
 * Sends one notice, and gives back Lettermint's id for it. From `legal@` and
 * never tracked. Null: this key already sent an earlier form of this email, so
 * it went out (a release in between can change how it looks).
 */
export function legalNoticeMailer(urls: Urls = APP_URLS, getClient: typeof getEmailClient = getEmailClient): (notice: Notice) => Promise<string | null> {
  // The same file goes to everyone in a run.
  const files = new Map<string, Promise<string>>();
  const fileFor = (v: NoticeVersion, effectiveAt: Date) => {
    const key = `${fileOf(v)} ${effectiveAt.toISOString()}`;
    const made = files.get(key) ?? legalPdf({ ...v, effectiveAt }).then((pdf) => Buffer.from(pdf).toString("base64"));
    files.set(key, made);
    return made;
  };

  return async (notice) => {
    const { subject, html, attachments } = await renderLegalNotice(notice, urls);
    let email = getClient().from(sender("legal")).to(notice.email).subject(subject).html(html).metadata({ legal_notice: notice.id });
    for (const v of notice.versions.filter((v) => attachments.includes(fileOf(v)))) {
      email = email.attach({ filename: fileOf(v), content: await fileFor(v, notice.effectiveAt), contentType: "application/pdf" });
    }
    try {
      return (await email.send({ idempotencyKey: notice.id })).message_id;
    } catch (error) {
      if (error instanceof ConflictError && (error.details as { reason?: string } | undefined)?.reason === "invalid_idempotent_request") return null;
      if (error instanceof ValidationError) throw new NoticeRefusedError(error.message);
      throw error;
    }
  };
}
