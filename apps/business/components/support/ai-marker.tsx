import { Sparkles } from "lucide-react";
import { AI_COPY } from "@/lib/support/copy";
import { cn } from "@/lib/utils";

/**
 * The assistant's visible marker: the sparkle icon and its name. Every place
 * that shows the assistant uses this, so the AI looks the same everywhere
 * (EU AI Act Art. 50). The icon is decorative; the text carries the meaning.
 */
export function AiMarker({ label = AI_COPY.name, className }: { label?: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      <Sparkles aria-hidden className="size-3 shrink-0" />
      <span>{label}</span>
    </span>
  );
}
