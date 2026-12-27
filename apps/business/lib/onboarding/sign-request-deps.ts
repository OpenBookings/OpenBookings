import { query, withTransaction, type Queryable } from "@openbookings/db";
import { currentLegal } from "@openbookings/site-config/legal";
import { emailDomainAcceptsMail } from "@openbookings/mailing/email-domain";
import { sendAgreementCopy } from "@/lib/mailing/host-agreement-copy";
import { renderSignAccepted, renderSignRequest, sendLegalMail } from "@/lib/mailing/sign-request";
import type { SignRequestDeps } from "./sign-requests";

/** The shared pool as a Queryable. */
const pool: Queryable = { query: async (text, values) => ({ rows: await query(text, values) }) };

/** The real database and mail behind sign requests. */
export function signRequestDeps(): SignRequestDeps {
  return {
    db: pool,
    transaction: (fn) => withTransaction((client) => fn(client)),
    agreement: () => currentLegal("host-agreement"),
    acceptsMail: (email) => emailDomainAcceptsMail(email),
    mail: {
      request: async ({ to, ...mail }) => sendLegalMail(to, renderSignRequest(mail)),
      copy: (input) => sendAgreementCopy(input),
      accepted: async ({ to, ...input }) => sendLegalMail(to, renderSignAccepted(input)),
    },
  };
}
