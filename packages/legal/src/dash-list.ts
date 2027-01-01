const OPEN = "<DashList items={[";

/** `<DashList items={["…"]} />`, as the .mdx files write it, to a Markdown list inside the tag. */
export function plainDashLists(mdx: string): string {
  const [before, ...lists] = mdx.split(OPEN);
  const plain = lists.map((list) => {
    const close = /\]\}\s*\/>/.exec(list);
    if (!close) return OPEN + list;
    const rows = JSON.parse(`[${list.slice(0, close.index).trim().replace(/,$/, "")}]`) as string[];
    return `<DashList>\n\n${rows.map((row) => `- ${row}`).join("\n")}\n\n</DashList>${list.slice(close.index + close[0].length)}`;
  });
  return before + plain.join("");
}
