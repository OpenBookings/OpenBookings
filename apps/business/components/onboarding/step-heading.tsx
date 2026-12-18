import type { ReactNode } from "react";

/** The step's title (Gloock) and the one line under it. */
export function StepHeading({ title, subtitle }: { title: ReactNode; subtitle?: ReactNode }) {
  return (
    <div className="grid gap-2.5">
      <h1 className="text-balance font-serif text-[30px] leading-[1.1] md:text-[38px]">{title}</h1>
      {subtitle ? <p className="text-[15px] text-muted-foreground">{subtitle}</p> : null}
    </div>
  );
}
