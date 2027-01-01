"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { LEGAL_DOCUMENT_LABELS, type LegalDocument } from "@openbookings/legal/editor";
import { Button } from "@/components/ui/button";
import { adminStartDraft } from "@/lib/legal-actions";

export function NewDraftButton({ document }: { document: LegalDocument }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      aria-label={`New draft of the ${LEGAL_DOCUMENT_LABELS[document]}`}
      onClick={() => start(async () => router.push(`/legal/drafts/${await adminStartDraft(document)}`))}
    >
      New draft
    </Button>
  );
}
