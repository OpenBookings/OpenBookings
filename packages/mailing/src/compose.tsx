/** @jsxImportSource react */
import { render } from "react-email";
import { MailLayout, type LayoutProps } from "./layout";

/** One finished email: what the guest or host sees. */
export type ActionMail = { subject: string; html: string };

export type ComposeInput = LayoutProps & { subject: string };

/** React's own markers sit in the middle of sentences; Outlook's `<!--[if mso]>` must stay. */
const REACT_MARKERS = /<!--(?: |\/?\$|\w+)-->/g;

/** Gmail turns this one into the <u> that GMAIL_DARK in layout.tsx looks for; React Email writes a longer one. */
const DOCTYPE = /^<!DOCTYPE[^>]*>/;

/** Until none are left: taking one out can join the text around it into a new one. */
function withoutReactMarkers(html: string): string {
  let before: string;
  do {
    before = html;
    html = html.replace(REACT_MARKERS, "");
  } while (html !== before);
  return html;
}

/** Renders one email. React escapes everything a guest or host typed. */
export async function composeMail({ subject, ...layout }: ComposeInput): Promise<ActionMail> {
  const html = await render(<MailLayout {...layout} />);
  return { subject, html: withoutReactMarkers(html.replace(DOCTYPE, "<!DOCTYPE html>")) };
}
