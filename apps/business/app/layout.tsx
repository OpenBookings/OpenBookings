import type { Metadata, Viewport } from "next";
import { Gloock, Allura, Libre_Franklin, Cormorant_Garamond, DM_Sans } from "next/font/google";
import { PostHogProvider, CookieConsentProvider } from "@openbookings/analytics/client";
import { consentBannerVersion } from "@openbookings/analytics/consent-events";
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

const allura = Allura({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-allura",
  display: "swap",
});

const cormorant = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["300", "400", "700"],
  style: ["normal", "italic"],
  variable: "--font-cormorant",
  display: "swap",
});

const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
  variable: "--font-dm-sans",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export const metadata: Metadata = {
  title: "OpenBookings Business",
  description: "Manage your properties on OpenBookings",
  icons: {
    icon: "/favicon.ico",
  },
};

// The wording a host is shown when deciding about cookies: the banner and the
// version of the Privacy notice for hosts it links to. Stored with every
// consent event, like the guest site's.
const BANNER_VERSION = consentBannerVersion(HOST_PRIVACY_DOC_ID);

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`dark ${libreFranklin.variable} ${gloock.variable} ${allura.variable} ${cormorant.variable} ${dmSans.variable}`}
    >
      <head />
      <body>
        <CookieConsentProvider bannerVersion={BANNER_VERSION}>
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
