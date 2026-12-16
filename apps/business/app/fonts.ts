import { Gloock, Libre_Franklin } from "next/font/google";

// Shared by the root layout and global-error.tsx, which replaces the layout
// and so has to load the fonts itself.

export const libreFranklin = Libre_Franklin({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
  weight: ["300", "400", "500", "600", "700"],
});

export const gloock = Gloock({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-gloock",
  display: "swap",
});
