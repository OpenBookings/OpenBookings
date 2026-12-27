import { BRAND_ICON_URL, BRAND_NAME, publicEnvScript, SELF_HOSTED } from "@openbookings/site-config";
import type { Metadata, Viewport } from "next";
import { PostHogProvider, CookieConsentProvider } from "@openbookings/analytics/client";
import { HOST_PRIVACY_DOC_ID } from "@openbookings/authz/host-privacy";
import { AnalyticsIdentity } from "@/components/AnalyticsIdentity";
import { CookieBanner } from "@/components/CookieBanner";
import { gloock, libreFranklin } from "./fonts";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export const metadata: Metadata = {
  title: { default: `${BRAND_NAME} Business`, template: `%s · ${BRAND_NAME} Business` },
  description: `Manage your properties on ${BRAND_NAME}`,
  icons: {
    icon: BRAND_ICON_URL ?? "/favicon.ico",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`dark ${libreFranklin.variable} ${gloock.variable}`}
    >
      <head>
        {/* The operator's public settings, on a self-hosted site (packages/site-config). */}
        {/* eslint-disable-next-line react/no-danger */}
        {SELF_HOSTED && <script dangerouslySetInnerHTML={{ __html: publicEnvScript() }} />}
      </head>
      <body>
        <CookieConsentProvider site="host" documentId={SELF_HOSTED ? "host-privacy@operator" : HOST_PRIVACY_DOC_ID}>
          <PostHogProvider>
            <AnalyticsIdentity />
            <CookieBanner />
            {children}
          </PostHogProvider>
        </CookieConsentProvider>
      </body>
    </html>
  );
}
