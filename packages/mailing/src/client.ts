import { Lettermint, type EmailBuilder } from "lettermint";
import { createTransport, type SendMailOptions } from "nodemailer";

let cachedClient: Lettermint | null = null;
let ownClient: (() => EmailBuilder) | null = null;

/**
 * A new email, ready to fill in: `getEmailClient().from(...).to(...).send()`.
 * Lettermint by default; any mail server with `EMAIL_TRANSPORT=smtp` and
 * `SMTP_URL` (smtps://user:password@smtp.example.com, or smtp:// on port 587).
 *
 * Each call starts an empty, immutable builder (every setter returns a new
 * one), so emails composed at the same time never share recipients or
 * content. The Lettermint client behind it is created once.
 *
 * With `EMAIL_TRANSPORT=console` (local development only), emails are printed
 * to the terminal instead of sent, so the apps run without an email provider:
 * a sign-in link shows up in the dev server's output. It is refused in
 * production, where a silent "sent" that went nowhere would lose real mail.
 */
export function getEmailClient(): EmailBuilder {
  if (ownClient) return ownClient();
  if (cachedClient) return cachedClient.emails.compose();

  const transport = process.env.EMAIL_TRANSPORT?.trim();
  if (transport === "smtp") {
    const url = process.env.SMTP_URL?.trim();
    if (!url) throw new Error("SMTP_URL is required with EMAIL_TRANSPORT=smtp.");
    const server = createTransport(url);
    ownClient = () => smtpEmailClient((message) => server.sendMail(message));
    return ownClient();
  }

  if (transport === "console") {
    if (process.env.NODE_ENV === "production") {
      throw new Error("EMAIL_TRANSPORT=console is for local development only; it is refused in production.");
    }
    ownClient = () => consoleEmailClient();
    return ownClient();
  }

  const token = process.env.LETTERMINT_PROJECT_TOKEN ?? "";

  if (!token || token.trim() === "") {
    throw new Error(
      "LETTERMINT_PROJECT_TOKEN is required; set it in your environment (or EMAIL_TRANSPORT=smtp with SMTP_URL, or EMAIL_TRANSPORT=console for local development)."
    );
  }

  cachedClient = new Lettermint({ sendingToken: token });
  return cachedClient.emails.compose();
}

type Fields = Record<string, unknown[]>;

/**
 * The shape of Lettermint's builder around another way to send: every setter
 * returns a new builder with that call recorded, and `send()` hands over the
 * calls by name. `attach` may be called more than once; for the others the
 * last call counts.
 */
function recordingClient(send: (fields: Fields) => Promise<{ message_id: string; status: string }>): EmailBuilder {
  const builder = (fields: Fields): EmailBuilder =>
    new Proxy(
      {},
      {
        get(_target, prop) {
          // Not a thenable: awaiting the builder must not call send().
          if (prop === "then") return undefined;
          if (prop === "send") return () => send(fields);
          return (...args: unknown[]) =>
            builder({ ...fields, [String(prop)]: prop === "attach" ? [...(fields.attach ?? []), ...args] : args });
        },
      },
    ) as EmailBuilder;

  return builder({});
}

/**
 * Prints the message instead of sending it. Links are listed separately, since
 * the HTML is hard to read in a terminal and the sign-in link is usually what
 * you came for.
 */
export function consoleEmailClient(log: (text: string) => void = console.log): EmailBuilder {
  return recordingClient(async (fields) => {
    log(formatConsoleEmail(fields));
    return { message_id: `console-${Date.now()}`, status: "logged" };
  });
}

/** What `smtpEmailClient` can send. Another setter would silently lose its value, so it is refused. */
const SMTP_FIELDS = new Set(["from", "to", "subject", "html", "text", "attach"]);

export function smtpEmailClient(sendMail: (message: SendMailOptions) => Promise<{ messageId: string }>): EmailBuilder {
  return recordingClient(async (fields) => {
    const unknown = Object.keys(fields).filter((name) => !SMTP_FIELDS.has(name));
    if (unknown.length > 0) throw new Error(`Not supported over SMTP: ${unknown.join(", ")}`);
    const attachments = (fields.attach ?? []) as { filename: string; content: string; contentType?: string }[];
    const { messageId } = await sendMail({
      from: fields.from?.[0] as string,
      // Lettermint's `to` takes one address, several, or a list.
      to: fields.to?.flat() as string[],
      subject: fields.subject?.[0] as string,
      html: fields.html?.[0] as string | undefined,
      text: fields.text?.[0] as string | undefined,
      attachments: attachments.map((a) => ({ filename: a.filename, content: a.content, encoding: "base64", contentType: a.contentType })),
    });
    return { message_id: messageId, status: "sent" };
  });
}

export function formatConsoleEmail(fields: Fields): string {
  const first = (key: string) => {
    const value = fields[key]?.[0];
    return Array.isArray(value) ? value.join(", ") : value === undefined ? "" : String(value);
  };
  const html = first("html");
  const text = first("text");
  // Clickable links only: href targets in the HTML and bare URLs in the text,
  // not the image sources (logos, tracking pixels).
  const hrefs = [...html.matchAll(/href\s*=\s*["'](https?:\/\/[^"']+)["']/gi)].map((m) => m[1]!);
  const bare = text.match(/https?:\/\/[^\s"'<>]+/g) ?? [];
  const links = [...new Set([...hrefs, ...bare].map((url) => url.replace(/&amp;/g, "&")))];
  const lines = [
    "",
    "──── email (EMAIL_TRANSPORT=console, not sent) ────",
    `From:    ${first("from")}`,
    `To:      ${first("to")}`,
    `Subject: ${first("subject")}`,
  ];
  if (text) lines.push("", text.trim());
  if (links.length > 0) lines.push("", "Links:", ...links.map((url) => `  ${url}`));
  lines.push("────────────────────────────────────────────────────", "");
  return lines.join("\n");
}
