import { BRAND_LOGO_URL, BRAND_NAME, WEB_URL } from "@openbookings/site-config";
import type { Metadata } from "next";
import { Gloock, Libre_Franklin } from "next/font/google";
import "./site.css";

const gloock = Gloock({ weight: "400", subsets: ["latin"], display: "swap", variable: "--font-gloock" });
const libreFranklin = Libre_Franklin({ subsets: ["latin"], display: "swap", variable: "--font-libre-franklin" });

export const metadata: Metadata = {
  metadataBase: process.env.NEXT_PUBLIC_LEGAL_SITE_URL ? new URL(process.env.NEXT_PUBLIC_LEGAL_SITE_URL) : undefined,
  title: { default: `Legal · ${BRAND_NAME}`, template: `%s · ${BRAND_NAME}` },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${gloock.variable} ${libreFranklin.variable}`}>
      <body>
        <header className="top">
          <a href={WEB_URL}>
            {/* eslint-disable-next-line @next/next/no-img-element -- one small picture, already on the CDN */}
            <img src={BRAND_LOGO_URL} alt={BRAND_NAME} height={32} />
          </a>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
