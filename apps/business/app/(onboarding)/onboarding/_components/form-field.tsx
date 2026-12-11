import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/** A label over its input, an optional ⓘ beside the label, and the field's message. */
export function FormField({
  id,
  label,
  info,
  error,
  note,
  className,
  children,
}: {
  id: string;
  label: string;
  info?: ReactNode;
  error?: ReactNode;
  /** A quiet line under the input when there is no error (e.g. why it is locked). */
  note?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("grid min-w-0 content-start gap-2", className)} data-invalid={error ? true : undefined}>
      <div className="flex items-center gap-1.5">
        <Label htmlFor={id} className="text-[13px] font-medium text-muted-foreground">
          {label}
        </Label>
        {info}
      </div>
      {children}
      {error ? (
        <div role="alert" id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </div>
      ) : note ? (
        <p className="text-xs text-muted-foreground">{note}</p>
      ) : null}
    </div>
  );
}

/** The onboarding forms' input height: a little taller than the dashboard's, as in the concept. */
export const FIELD_INPUT = "h-10";
