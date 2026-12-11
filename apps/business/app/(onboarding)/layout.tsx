import { SessionEntryOverlay } from "@/components/SessionEntryOverlay";

/**
 * Host onboarding, in the Console's look (DESIGN_SYSTEM §3.3). The welcome
 * screen is full-bleed; each step page draws its own rail and bottom bar
 * (see onboarding/_components/shell.tsx), so the rail always shows the
 * progress that page just read.
 */
export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-dvh bg-background text-foreground">
      <SessionEntryOverlay />
      {children}
    </main>
  );
}
