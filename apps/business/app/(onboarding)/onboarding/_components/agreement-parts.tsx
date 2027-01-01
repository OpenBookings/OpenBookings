import type { ReactNode } from "react";
import { CheckIcon } from "lucide-react";
import type { ShownAgreement } from "../_lib/agreement-text";
import { SectionLabel } from "@/components/dashboard/page-header";

/** The agreement screen's two columns: the text, and beside it In short and the signing panel. */
export function AgreementColumns({ document, side }: { document: ReactNode; side: ReactNode }) {
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="order-2 min-w-0 lg:order-1">{document}</div>
      <div className="order-1 grid content-start gap-4 lg:order-2">{side}</div>
    </div>
  );
}

/** Beside the text: "In short", cut to four lines, or for an announced version what changes and from when. */
export function AgreementSummary({ agreement: { upcoming, inShort } }: { agreement: Pick<ShownAgreement, "upcoming" | "inShort"> }) {
  if (upcoming) {
    return (
      <div role="status" className="grid gap-3.5 rounded-xl border bg-card px-5 py-5">
        <SectionLabel>Changes on {upcoming.from}</SectionLabel>
        <p className="whitespace-pre-line text-sm">{upcoming.summary}</p>
      </div>
    );
  }
  if (inShort.length === 0) return null;
  return (
    <div className="grid gap-3.5 rounded-xl border bg-card px-5 py-5">
      <SectionLabel>In short</SectionLabel>
      <ul className="grid gap-3 text-sm">
        {inShort.map((line) => (
          <li key={line} className="grid grid-cols-[16px_1fr] gap-2.5">
            <span aria-hidden className="mt-2 size-1.5 rounded-full bg-muted-foreground" />
            {line}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** After accepting: what was accepted, when and by whom, and where the copy went. */
export function AcceptedReceipt({ version, when, by }: { version: string; when: string; by: string }) {
  return (
    <div className="grid gap-3">
      <div className="grid gap-4 rounded-xl border bg-card px-5 py-5" role="status">
        <p className="flex items-center gap-2.5 font-semibold">
          <span className="flex size-7 items-center justify-center rounded-full bg-surface-overlay text-state-positive">
            <CheckIcon aria-hidden className="size-3.5" strokeWidth={2.5} />
          </span>
          Accepted
        </p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Version</dt>
          <dd className="text-right">{version}</dd>
          <dt className="text-muted-foreground">When</dt>
          <dd className="text-right">{when}</dd>
          <dt className="text-muted-foreground">By</dt>
          <dd className="text-right">{by}</dd>
        </dl>
      </div>
      <p className="px-1 text-sm text-muted-foreground">A copy is in your inbox.</p>
    </div>
  );
}
