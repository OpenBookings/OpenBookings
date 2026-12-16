"use client";

import { createContext, useContext } from "react";

/**
 * Why the last draft save failed, or null. A step's form provides it around
 * its OnboardingShell, so the rail can stop saying "Saved as you go" when that
 * isn't true. Steps without a form leave it null.
 */
export const DraftSaveError = createContext<string | null>(null);

/** The rail's line: "Saved as you go", or why the last change wasn't. */
export function DraftSaveStatus() {
  const error = useContext(DraftSaveError);
  if (error) {
    return (
      <p role="alert" className="mt-auto text-xs text-destructive">
        {error}
      </p>
    );
  }
  return <p className="mt-auto text-xs text-muted-foreground">Saved as you go</p>;
}

/** Phones have no rail: the same message under the form, only there. */
export function PhoneDraftSaveError({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-sm text-destructive md:hidden">
      {error}
    </p>
  );
}
