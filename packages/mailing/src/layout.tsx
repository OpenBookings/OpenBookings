/** @jsxImportSource react */
import { BRAND_COMPANY, BRAND_LOGO_URL, BRAND_NAME, SELF_HOSTED, SUPPORT_EMAIL } from "@openbookings/site-config";
import type { ReactNode } from "react";
import { Body, Button, Container, Head, Heading as H, Html, Img, Link, Preview, Section, Text } from "react-email";
import { BACKGROUND, CREAM, HEADLINES, headlinePicture, pictureUrl, type HeadlineId, type Look } from "./headlines";

/** Named, never loaded: Google Fonts would hand the reader's IP address to Google. Without them the next font shows. */
const SANS = "'Libre Franklin', Helvetica, Arial, sans-serif";
const SERIF = "Gloock, Georgia, serif";
const INK = "#16161a";
const LOGO = BRAND_LOGO_URL;

/** The block under the button: cream on a colour email, the floor of the room on a night one. */
const DETAILS = {
  colour: { background: CREAM, text: INK, muted: "#5d5560", line: "#d5cdc0" },
  night: { background: "#1d2036", text: CREAM, muted: "#b4b6c9", line: "#3a3e5c" },
} as const satisfies Record<Look, Record<string, string>>;

/**
 * Gmail on iPhone inverts every colour in dark mode, but not pictures or
 * gradients. So a dark background is also a gradient, and the text on it sits
 * in two layers that turn the inverted colours back (in light mode they change
 * nothing). A picture inside them would come out inverted. Only Gmail puts a
 * <u> before the body, so only Gmail reads this.
 * https://www.hteumeuleu.com/2021/fixing-gmail-dark-mode-css-blend-modes/
 */
const GMAIL_DARK = ["screen", "difference"].map((mode) => `u + .body .gmail-${mode} { background: #000; mix-blend-mode: ${mode}; }`).join("\n");
const keepDark = (color: string) => ({ backgroundColor: color, backgroundImage: `linear-gradient(${color},${color})` });
const KeepText = ({ children }: { children: ReactNode }) => (
  <div className="gmail-screen">
    <div className="gmail-difference">{children}</div>
  </div>
);

/** Next's server code has no React context, so the two colour emails pass `on="colour"` themselves. */
type On = { on?: Look };

/** A small heading in the details. */
export function Heading({ children }: { children: ReactNode }) {
  return (
    <H as="h2" style={{ margin: "0 0 12px", fontFamily: SERIF, fontWeight: 400, fontSize: 26, lineHeight: 1.2, wordBreak: "break-word" }}>
      {children}
    </H>
  );
}

/** A paragraph in the details. */
export function Para({ children }: { children: ReactNode }) {
  return <Text style={{ margin: "0 0 16px", fontFamily: SANS, fontSize: 15, lineHeight: 1.6, wordBreak: "break-word" }}>{children}</Text>;
}

/** Small print in the details. */
export function Small({ children, on = "night" }: On & { children: ReactNode }) {
  return <Text style={{ margin: "0 0 16px", fontFamily: SANS, fontSize: 13, lineHeight: 1.7, color: DETAILS[on].muted, wordBreak: "break-word" }}>{children}</Text>;
}

export function MailLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} style={{ color: "inherit", textDecoration: "underline" }}>
      {children}
    </Link>
  );
}

export const Support = () => <MailLink href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</MailLink>;

export type MailRow = {
  label: ReactNode;
  amount?: ReactNode;
  /** room: a room's name. note: about the room. terms: when it can be cancelled. total: opens the totals. grand: the sum. */
  kind?: "room" | "note" | "terms" | "total" | "grand";
};

/** Lines with an amount on the right. */
export function Rows({ rows, on = "night" }: On & { rows: MailRow[] }) {
  const { muted, line } = DETAILS[on];
  return (
    <table width="100%" cellPadding={0} cellSpacing={0} border={0} role="presentation" style={{ margin: "0 0 28px" }}>
      <tbody>
        {rows.map((r, i) => {
          const cell = {
            fontFamily: SANS,
            fontSize: 15,
            lineHeight: 1.6,
            verticalAlign: "top",
            wordBreak: "break-word",
            padding: r.kind === "note" ? "0 0 4px" : r.kind === "terms" ? "0 0 12px" : "8px 0",
            ...(r.kind === "room" ? { fontWeight: 600, paddingTop: i ? 24 : 0, paddingBottom: 0 } : {}),
            ...(r.kind === "note" ? { color: muted } : {}),
            ...(r.kind === "grand" ? { fontWeight: 600 } : {}),
            ...(r.kind === "total" ? { borderTop: `1px solid ${line}`, paddingTop: 18 } : {}),
          } as const;
          if (r.amount === undefined)
            return (
              <tr key={i}>
                <td colSpan={2} style={cell}>
                  {r.label}
                </td>
              </tr>
            );
          return (
            <tr key={i}>
              <td style={cell}>{r.label}</td>
              <td align="right" style={{ ...cell, paddingLeft: 16, whiteSpace: "nowrap" }}>
                {r.amount}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Label and value lines: what happened, when, where. Night emails only. */
export function Facts({ rows }: { rows: [label: string, value: ReactNode][] }) {
  const cell = { fontFamily: SANS, fontSize: 15, lineHeight: 1.6, verticalAlign: "top", padding: "6px 0" } as const;
  return (
    <table width="100%" cellPadding={0} cellSpacing={0} border={0} role="presentation" style={{ margin: "0 0 24px" }}>
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label}>
            <td width={104} style={{ ...cell, color: DETAILS.night.muted, paddingRight: 12 }}>
              {label}
            </td>
            <td style={{ ...cell, wordBreak: "break-word" }}>{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export type LayoutProps = {
  preheader: string;
  headline: HeadlineId;
  /** What someone opens the email for: one entry per group, at most four short lines in all. */
  facts: ReactNode[];
  /** The payout alert has none, on purpose. */
  button?: { href: string; label: string };
  details?: ReactNode;
};

/**
 * Every email: a poster (logo, headline, facts, one button, sometimes a picture), then the details.
 * The headline pictures are on our CDN, so a self-hosted site sends its headlines as text.
 */
export function MailLayout({ preheader, headline, facts, button, details }: LayoutProps) {
  const { look } = HEADLINES[headline];
  const picture = headlinePicture(headline);
  const art = pictureUrl(headline);
  const background = BACKGROUND[look];
  const below = (
    <>
      {details}
      <Small on={look}>
        Questions? <Support />
        <br />
        {BRAND_COMPANY}
      </Small>
    </>
  );
  return (
    <Html lang="en">
      <Head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <meta name="color-scheme" content="dark" />
        <style>{GMAIL_DARK}</style>
      </Head>
      <Preview>{preheader}</Preview>
      <Body className="body" style={{ margin: 0, padding: 0, ...keepDark(background) }}>
        <Container style={{ width: "100%", maxWidth: 480, margin: "0 auto", ...keepDark(background), color: CREAM }}>
          <Section style={{ padding: art ? "28px 28px 40px" : "28px 28px 56px" }}>
            <Img src={LOGO} alt={BRAND_NAME} width={60} style={{ height: "auto", fontFamily: SANS, fontSize: 9, color: CREAM }} />
            {SELF_HOSTED ? (
              <KeepText>
                <H as="h1" style={{ margin: "44px 0 0", fontFamily: SERIF, fontWeight: 400, fontSize: 40, lineHeight: 1.1, color: CREAM }}>
                  {picture.alt}
                </H>
              </KeepText>
            ) : (
              <H as="h1" style={{ margin: "44px 0 0" }}>
                {/* The alt text is styled: it is the headline when pictures are off. */}
                <Img
                  src={picture.src}
                  alt={picture.alt}
                  width={picture.width}
                  height={picture.height}
                  style={{ maxWidth: "100%", height: "auto", fontFamily: SERIF, fontWeight: 400, fontSize: 40, lineHeight: 1.1, color: CREAM }}
                />
              </H>
            )}
            <KeepText>
              {facts.map((fact, i) => (
                <Text key={i} style={{ margin: `${i ? 16 : picture.lines === 2 ? 30 : 24}px 0 0`, fontFamily: SANS, fontSize: 18, lineHeight: 1.6, color: CREAM, wordBreak: "break-word" }}>
                  {fact}
                </Text>
              ))}
              {button && (
                <Button
                  href={button.href}
                  style={{ display: "block", marginTop: 36, padding: "18px 24px", borderRadius: 10, backgroundColor: CREAM, color: INK, fontFamily: SANS, fontSize: 17, fontWeight: 600, textAlign: "center" }}
                >
                  {button.label}
                </Button>
              )}
            </KeepText>
          </Section>
          {art && <Img src={art} alt="" width={480} style={{ width: "100%", height: "auto" }} />}
          <Section style={{ padding: "44px 28px 36px", color: DETAILS[look].text, ...(look === "night" ? keepDark(DETAILS.night.background) : { backgroundColor: DETAILS.colour.background }) }}>
            {look === "night" ? <KeepText>{below}</KeepText> : below}
          </Section>
        </Container>
      </Body>
    </Html>
  );
}
