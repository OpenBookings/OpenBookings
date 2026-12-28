"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { AGREEMENT_TABS, sectionShown, type AgreementTab } from "../_lib/agreement-view";

const TabContext = createContext<AgreementTab>("all");

/**
 * The Host Agreement in the page, not behind a link: tabs for the parts hosts
 * check (Payments, Cancellation, Data) and All sections, over a panel that
 * scrolls on its own. The text is the published MDX, rendered on the server
 * with `agreementMdxComponents`, whose Section shows only under its tab.
 */
export function AgreementDocument({ children, initialTab = "payments" }: { children: ReactNode; initialTab?: AgreementTab }) {
  const [tab, setTab] = useState<AgreementTab>(initialTab);
  return (
    <section aria-label="Host Agreement" className="flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card">
      <div className="overflow-x-auto border-b px-4 py-3.5">
        <ToggleGroup
          type="single"
          value={tab}
          // A tab can't be switched off: one part is always showing.
          onValueChange={(value) => value && setTab(value as AgreementTab)}
          spacing={1.5}
          aria-label="Part of the agreement"
        >
          {AGREEMENT_TABS.map((t) => (
            <ToggleGroupItem
              key={t.value}
              value={t.value}
              size="sm"
              className="h-7 rounded-full bg-surface-overlay px-3 text-xs text-muted-foreground data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
            >
              {t.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="h-[28rem] overflow-y-auto px-5 py-6 md:h-[32rem] md:px-8" tabIndex={0} aria-label="Agreement text">
        <TabContext.Provider value={tab}>{children}</TabContext.Provider>
      </div>
    </section>
  );
}

/** The text's `<Section>`, shown only under its tab. */
export function AgreementSection({
  id,
  number,
  title,
  children,
}: {
  id: string;
  number?: string | number;
  title: string;
  children: ReactNode;
}) {
  const tab = useContext(TabContext);
  if (!sectionShown(tab, id)) return null;
  return (
    <section id={`agreement-${id}`} className="[&+section]:mt-10">
      <h2 className="mb-3 flex items-baseline gap-2 font-semibold text-[15px]">
        {number !== undefined ? <span className="text-muted-foreground">{number}.</span> : null}
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Text outside any section (the contact block): only under All sections. */
export function OnlyInAll({ children }: { children: ReactNode }) {
  const tab = useContext(TabContext);
  return tab === "all" ? <div className="mt-10 rounded-xl border p-5 text-sm">{children}</div> : null;
}
