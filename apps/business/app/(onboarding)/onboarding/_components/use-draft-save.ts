"use client";

import { useRef, useState } from "react";
import { runAction } from "@/lib/run-action";
import { saveDraft } from "../actions";
import { draftSaveMessage } from "../_lib/draft-save";
import type { ClientStep } from "../_lib/step-data";

/**
 * "Saved as you go": save the step's draft when something changed since the
 * last save that worked. A failed save (refused, or no connection) is said
 * out loud, and the next blur tries again instead of thinking it's saved.
 */
export function useDraftSave(
  step: ClientStep,
  initial: unknown,
  onFieldErrors?: (errors: Record<string, string>) => void,
) {
  const lastSaved = useRef(JSON.stringify(initial));
  const [saveError, setSaveError] = useState<string | null>(null);

  function save(next: unknown) {
    const json = JSON.stringify(next);
    if (json === lastSaved.current) return;
    lastSaved.current = json;
    const failed = (message: string) => {
      // Not saved: forget it was, so the next blur tries again.
      if (lastSaved.current === json) lastSaved.current = "";
      setSaveError(message);
    };
    void runAction(() => saveDraft(step, next)).then((outcome) => {
      if (!outcome.ok) return failed(outcome.message);
      const result = outcome.value;
      if (!result.ok) {
        if (result.fieldErrors) onFieldErrors?.(result.fieldErrors);
        return failed(draftSaveMessage(result.error));
      }
      if (lastSaved.current === json) setSaveError(null);
    });
  }

  return { saveError, save };
}
