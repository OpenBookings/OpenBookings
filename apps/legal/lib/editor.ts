import {
  convertLexicalToMarkdown, convertMarkdownToLexical, editorConfigFactory, EXPERIMENTAL_TableFeature,
} from "@payloadcms/richtext-lexical";
import type { SerializedEditorState } from "@payloadcms/richtext-lexical/lexical";

/** What the editor offers: Payload's own set, and tables. */
export const features: Parameters<typeof editorConfigFactory.fromFeatures>[0]["features"] = ({ defaultFeatures }) => [...defaultFeatures, EXPERIMENTAL_TableFeature()];

async function editorConfig() {
  const { default: config } = await import("@/payload.config");
  return editorConfigFactory.fromFeatures({ config: await config, features });
}

export async function fromMarkdown(markdown: string): Promise<SerializedEditorState> {
  return convertMarkdownToLexical({ editorConfig: await editorConfig(), markdown });
}

export async function toMarkdown(text: SerializedEditorState): Promise<string> {
  return convertLexicalToMarkdown({ editorConfig: await editorConfig(), data: text });
}
