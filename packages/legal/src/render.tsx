import type { Element, ElementContent } from "hast";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import type { MdxJsxFlowElement, MdxJsxTextElement } from "mdast-util-mdx";
import type { ComponentProps } from "react";
import * as jsxRuntime from "react/jsx-runtime";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { parseLegalMarkdown } from "./markdown";
import type { LegalLocale } from "./types";
import { DashItem, Meta } from "./ui/elements";
import { legalMdxComponents } from "./ui/mdx-components";

/** A tag becomes a plain element with its name, which the component map then resolves: nothing is evaluated. */
function tag(state: { all(node: MdxJsxFlowElement | MdxJsxTextElement): ElementContent[] }, node: MdxJsxFlowElement | MdxJsxTextElement): Element {
  let children = state.all(node);
  if (node.name === "DashList") {
    children = children.flatMap((list) => (list.type === "element" && list.tagName === "ul" ? list.children : []));
    children = children.flatMap((row) => (row.type === "element" ? [{ ...row, tagName: "DashItem" }] : []));
  }
  const properties = Object.fromEntries(node.attributes.map((a) => ["name" in a ? a.name : "", String(a.value)]));
  return { type: "element", tagName: node.name!, properties, children };
}

/** A legal text from the database, in the same design as the MDX files. */
export function LegalBody({ markdown, locale, components }: { markdown: string; locale: LegalLocale; /** Instead of the legal pages' own. */ components?: typeof legalMdxComponents }) {
  const hast = unified()
    .use(remarkRehype, { handlers: { mdxJsxFlowElement: tag, mdxJsxTextElement: tag } })
    .runSync(parseLegalMarkdown(markdown));
  return toJsxRuntime(hast, {
    ...jsxRuntime,
    components: { ...legalMdxComponents, DashItem, Meta: (props: ComponentProps<typeof Meta>) => <Meta {...props} locale={locale} />, ...components } as never,
  });
}
