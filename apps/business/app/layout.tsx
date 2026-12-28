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
  title: { default: "OpenBookings Business", template: "%s · OpenBookings Business" },
  description: "Manage your properties on OpenBookings",
  icons: {
    icon: "/favicon.ico",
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
      <head />
      <body>
        <CookieConsentProvider site="host" documentId={HOST_PRIVACY_DOC_ID}>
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
