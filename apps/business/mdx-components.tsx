import type { MDXComponents } from "mdx/types";
import { legalMdxComponents } from "@openbookings/legal/ui";

/** The only MDX in this app is the legal texts (`content/legal`). */
export function useMDXComponents(components: MDXComponents): MDXComponents {
  return { ...legalMdxComponents, ...components };
}
