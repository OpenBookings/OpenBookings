"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { LEGAL_DOCUMENT_LABELS, type LegalDocument } from "@openbookings/legal/editor";
import { Button } from "@/components/ui/button";
import { adminStartDraft } from "@/lib/legal-actions";
import { runAction } from "@/lib/run-action";

export function NewDraftButton({ document }: { document: LegalDocument }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        aria-label={`New draft of the ${LEGAL_DOCUMENT_LABELS[document]}`}
        onClick={() =>
          start(async () => {
            const started = await runAction(() => adminStartDraft(document));
            if (started.ok) router.push(`/legal/drafts/${started.value}`);
            else setError(started.message);
          })
        }
      >
        New draft
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </>
  );
}
