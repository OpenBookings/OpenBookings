import { currentLegal } from "@openbookings/site-config/legal";
import type { Metadata, Viewport } from "next";
import { PostHogProvider, CookieConsentProvider } from "@openbookings/analytics/client";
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

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The privacy notice the cookie banner links to, stored with every cookie
  // choice. Every page waits for this, so not for long.
  const privacy = await currentLegal("host-privacy", { timeoutMs: 1000 });
  return (
    <html
      lang="en"
      className={`dark ${libreFranklin.variable} ${gloock.variable}`}
    >
      <head />
      <body>
        <CookieConsentProvider site="host" documentId={privacy?.docId}>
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
