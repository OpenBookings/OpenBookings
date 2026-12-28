import type { MDXComponents } from "mdx/types";
import { AgreementSection, OnlyInAll } from "./agreement-document";

/**
 * The Host Agreement's MDX inside the onboarding document panel: Console
 * tokens instead of the legal page's white-alpha styles, sections that follow
 * the tabs, and no Lead (its summary is the "In short" panel beside it).
 */
export const agreementMdxComponents: MDXComponents = {
  Section: AgreementSection,
  Lead: () => null,
  Panel: OnlyInAll,
  p: ({ children }) => <p className="mb-3 text-sm leading-relaxed text-muted-foreground">{children}</p>,
  h3: ({ children }) => <h3 className="mt-6 mb-2 font-semibold text-foreground text-sm">{children}</h3>,
  ul: ({ children }) => <ul className="mb-4 grid gap-2">{children}</ul>,
  li: ({ children }) => (
    <li className="flex items-start gap-3 text-sm leading-relaxed text-muted-foreground">
      <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-muted-foreground" />
      <span className="min-w-0">{children}</span>
    </li>
  ),
  strong: ({ children }) => <strong className="font-medium text-foreground">{children}</strong>,
  a: ({ href, children }) => (
    <a
      href={href ?? "#"}
      className="text-foreground underline decoration-line-strong underline-offset-2 hover:decoration-foreground"
      {...(href?.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer" } : {})}
    >
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className="mb-4 overflow-x-auto rounded-lg border">
      <table className="w-full text-sm">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="border-b bg-surface-overlay">{children}</thead>,
  tbody: ({ children }) => <tbody className="[&>tr]:border-b [&>tr:last-child]:border-0">{children}</tbody>,
  th: ({ children }) => (
    <th className="px-3 py-2 text-left font-semibold text-[11px] text-muted-foreground uppercase tracking-[0.1em]">{children}</th>
  ),
  td: ({ children }) => <td className="px-3 py-2 align-top text-muted-foreground leading-snug">{children}</td>,
};
