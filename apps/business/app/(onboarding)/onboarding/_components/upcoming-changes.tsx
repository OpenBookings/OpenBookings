"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CheckIcon } from "lucide-react";
import { SectionLabel } from "@/components/dashboard/page-header";

const never = () => () => {};

/**
 * The second step: the version in force is accepted, and what the announced
 * one changes. Takes the focus when it appears after Accept, whose button is
 * gone then; not when the page opens with it.
 */
export function UpcomingChanges({ accepted, from, summary }: { accepted: string; from: string; summary: string }) {
  const block = useRef<HTMLDivElement>(null);
  const hydrating = useSyncExternalStore(never, () => false, () => true);
  const [appeared] = useState(!hydrating);
  useEffect(() => {
    if (appeared) block.current?.focus();
  }, [appeared]);

  return (
    <div ref={block} tabIndex={-1} className="grid gap-3.5 rounded-xl border bg-card px-5 py-5 outline-none">
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <CheckIcon aria-hidden className="size-3.5 text-state-positive" strokeWidth={2.5} />
        Version {accepted} accepted
      </p>
      <SectionLabel>Changes on {from}</SectionLabel>
      <p className="whitespace-pre-line text-sm">{summary}</p>
    </div>
  );
}
