import { redirect } from "next/navigation";
import { SELF_HOSTED } from "@openbookings/site-config";
import { Allura, Cormorant_Garamond, DM_Sans } from "next/font/google";
import { Nav } from "@/components/business/Nav";
import { Hero } from "@/components/business/Hero";
import { Mechanism } from "@/components/business/Mechanism";
import { CostCalculator } from "@/components/business/CostCalculator";
import { RateLock } from "@/components/business/RateLock";
import { FoundersNote } from "@/components/business/FoundersNote";
import { FAQ } from "@/components/business/FAQ";
import { FinalCTA } from "@/components/business/FinalCTA";

// The landing's own type, loaded here so the console never downloads it.
// FoundersNote's signature uses Allura; headings Cormorant; body DM Sans.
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

export default function MarketingPage() {
  // The page is about OpenBookings itself, so a self-hosted console starts at its sign-in.
  if (SELF_HOSTED) redirect("/login");

  return (
    <div
      className={`mk ${allura.variable} ${cormorant.variable} ${dmSans.variable} min-h-screen bg-mk-bg font-(family-name:--font-dm-sans) text-white`}
    >
      <Nav />
      <Hero />
      <Mechanism />
      <CostCalculator />
      <RateLock />
      <FoundersNote />
      <FAQ />
      <FinalCTA />
    </div>
  );
}
