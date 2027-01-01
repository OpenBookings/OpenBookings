/** `<DashList items={["…"]} />`, as the .mdx files write it, to a Markdown list inside the tag. */
export const plainDashLists = (mdx: string): string =>
  mdx.replace(/<DashList items=\{\[([\s\S]*?)\]\}\s*\/>/g, (_, items: string) => {
    const rows = JSON.parse(`[${items.trim().replace(/,$/, "")}]`) as string[];
    return `<DashList>\n\n${rows.map((row) => `- ${row}`).join("\n")}\n\n</DashList>`;
  });
