import { currentLegal } from "@openbookings/site-config/legal";
import type { Metadata } from "next";
import { PostHogProvider, CookieConsentProvider } from "@openbookings/analytics/client";
import { AnalyticsIdentity } from "@/components/AnalyticsIdentity";
import { CookieBanner } from "@/components/CookieBanner";
import { AuthToaster } from "@/components/auth/AuthToast";
import { NavigationProgress } from "@/components/NavigationProgress";
import { RecentSearchesConsentGate } from "@/components/search/RecentSearchesConsentGate";
import { BACKDROP_SCRIPT_ID } from "@openbookings/images";
import { BACKDROP_SCRIPT } from "@openbookings/images/backdrop-script";
import { NAV_HINT_SCRIPT } from "@/lib/nav-hint";
import { gloock, libreFranklin } from "./fonts";
import "./globals.css";

const siteUrl = process.env.NEXT_PUBLIC_WEB_URL || "https://openbookings.co";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "OpenBookings",
  description: "Quick, Easy & Open-Source",
  icons: {
    icon: "/Openbookings-logo-v2.svg",
  },
  openGraph: {
    type: "website",
    siteName: "OpenBookings",
    title: "OpenBookings",
    description: "Quick, Easy & Open-Source",
    // No `url`: every page that sets no Open Graph of its own would inherit
    // it and preview as the homepage. Without one, the shared URL counts.
    images: [
      {
        url: "/Open-graph-image.png",
        width: 1200,
        height: 630,
        alt: "OpenBookings — Quick, Easy & Open-Source",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "OpenBookings",
    description: "Quick, Easy & Open-Source",
    images: ["/Open-graph-image.png"],
  },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The privacy policy the cookie banner links to, stored with every cookie
  // choice. Every page waits for this, so not for long.
  const privacy = await currentLegal("privacy", { timeoutMs: 1000 });
  return (
    // suppressHydrationWarning: the scripts below set an attribute and CSS
    // variables on <html> before React hydrates.
    <html lang="en" className={`dark ${gloock.variable} ${libreFranklin.variable}`} suppressHydrationWarning>
      <head>
        {/* A constant written in lib/nav-hint.ts, with no request or user data
            in it. It has to be a plain inline script: next/script's
            beforeInteractive waits for the JS runtime, which is the delay
            this exists to avoid. */}
        {/* eslint-disable-next-line react/no-danger */}
        <script dangerouslySetInnerHTML={{ __html: NAV_HINT_SCRIPT }} />
        {/* The same, for the background photo (packages/images/src/backdrop-script.ts). */}
        {/* eslint-disable-next-line react/no-danger */}
        <script id={BACKDROP_SCRIPT_ID} dangerouslySetInnerHTML={{ __html: BACKDROP_SCRIPT }} />
      </head>
      <body>
        <NavigationProgress />
        <CookieConsentProvider site="guest" documentId={privacy?.docId}>
          <PostHogProvider>
            <AnalyticsIdentity />
            <RecentSearchesConsentGate />
            <CookieBanner />
            {children}
            <AuthToaster />
          </PostHogProvider>
        </CookieConsentProvider>
      </body>
    </html>
  );
}