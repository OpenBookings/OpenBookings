import { BRAND_ICON_URL, BRAND_NAME, publicEnvScript, SELF_HOSTED } from "@openbookings/site-config";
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
import { documentVersionId, getCurrentVersion, getDocument } from "@/lib/legal/documents";
import { gloock, libreFranklin } from "./fonts";
import "./globals.css";

/** Our tagline and link picture; a self-hosted site has neither unless its pages set their own. */
const DESCRIPTION = SELF_HOSTED ? undefined : "Quick, Easy & Open-Source";
const PICTURE = SELF_HOSTED ? undefined : "/Open-graph-image.png";

const siteUrl = process.env.NEXT_PUBLIC_WEB_URL || "https://openbookings.co";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: BRAND_NAME,
  description: DESCRIPTION,
  icons: {
    icon: BRAND_ICON_URL ?? "/Openbookings-logo-v2.svg",
  },
  openGraph: {
    type: "website",
    siteName: BRAND_NAME,
    title: BRAND_NAME,
    description: DESCRIPTION,
    // No `url`: every page that sets no Open Graph of its own would inherit
    // it and preview as the homepage. Without one, the shared URL counts.
    images: PICTURE && [
      {
        url: PICTURE,
        width: 1200,
        height: 630,
        alt: `${BRAND_NAME} — ${DESCRIPTION}`,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: BRAND_NAME,
    description: DESCRIPTION,
    images: PICTURE && [PICTURE],
  },
};

// The privacy policy version the cookie banner links to. The consent provider
// adds the guest site's consent version and stores both with every consent event.
const privacyPolicy = getDocument("privacy")!;
const PRIVACY_DOC_ID = SELF_HOSTED ? "privacy@operator" : documentVersionId("privacy", getCurrentVersion(privacyPolicy).version, "en");

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // suppressHydrationWarning: the scripts below set an attribute and CSS
    // variables on <html> before React hydrates.
    <html lang="en" className={`dark ${gloock.variable} ${libreFranklin.variable}`} suppressHydrationWarning>
      <head>
        {/* The operator's public settings, on a self-hosted site (packages/site-config). */}
        {/* eslint-disable-next-line react/no-danger */}
        {SELF_HOSTED && <script dangerouslySetInnerHTML={{ __html: publicEnvScript() }} />}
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
        <CookieConsentProvider site="guest" documentId={PRIVACY_DOC_ID}>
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