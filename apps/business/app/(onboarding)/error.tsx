"use client";

import { RouteError } from "@/components/route-error";

/** A step that throws keeps the host in onboarding with a retry, not a white screen. */
export default function OnboardingError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError error={error} retry={retry} className="min-h-dvh" />;
}
