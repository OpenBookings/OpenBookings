/** @jsxImportSource react */
import { render } from "react-email";
import { MailLayout, type LayoutProps } from "./layout";

/** One finished email: what the guest or host sees. */
export type ActionMail = { subject: string; html: string };

export type ComposeInput = LayoutProps & { subject: string };

/** React's own markers sit in the middle of sentences; Outlook's `<!--[if mso]>` must stay. */
const REACT_MARKERS = /<!--(?: |\/?\$|\w+)-->/g;

/** Renders one email. React escapes everything a guest or host typed. */
export async function composeMail({ subject, ...layout }: ComposeInput): Promise<ActionMail> {
  return { subject, html: (await render(<MailLayout {...layout} />)).replace(REACT_MARKERS, "") };
}
