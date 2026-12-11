/**
 * How a release note's text is rendered on the docs site: plain Markdown
 * (remark, GitHub-flavoured), never MDX. Notes are written by pull request
 * authors, so nothing in them may run: raw HTML is dropped (remark-rehype's
 * default) and `{ }` stays text. changelog-markdown.test.ts holds this.
 */
import { createMarkdownRenderer } from 'fumadocs-core/content/md';
import { remarkGfm } from 'fumadocs-core/mdx-plugins/remark-gfm';

export const changelogMarkdown = createMarkdownRenderer({ remarkPlugins: [remarkGfm] });
