import { Gloock, Libre_Franklin } from "next/font/google";

// Shared by the root layout and global-error.tsx, which replaces the layout
// and so has to load the fonts itself.

export const gloock = Gloock({
  weight: "400",
  subsets: ["latin"],
  display: "swap",
  variable: "--font-gloock",
});

// globals.css has named Libre Franklin as `--font-sans` all along, but nothing
// ever loaded it, so every `font-sans` surface fell back to ui-sans-serif.
// DESIGN_SYSTEM.md §2.2, bug fix #1.
export const libreFranklin = Libre_Franklin({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-libre-franklin",
});
