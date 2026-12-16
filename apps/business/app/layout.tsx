import type { Metadata, Viewport } from "next";
import { Gloock, Libre_Franklin } from "next/font/google";
import { PostHogProvider, CookieConsentProvider } from "@openbookings/analytics/client";
import { HOST_PRIVACY_DOC_ID } from "@openbookings/authz/host-privacy";
import { AnalyticsIdentity } from "@/components/AnalyticsIdentity";
import { CookieBanner } from "@/components/CookieBanner";
import "./globals.css";

const libreFranklin = Libre_Franklin({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
  weight: ["300", "400", "500", "600", "700"],
});

const gloock = Gloock({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-gloock",
  display: "swap",
});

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
