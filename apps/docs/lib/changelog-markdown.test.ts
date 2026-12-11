import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { changelogMarkdown } from './changelog-markdown';

async function render(markdown: string): Promise<string> {
  return renderToStaticMarkup(await changelogMarkdown.MarkdownServer({ children: markdown }));
}

test('renders Markdown', async () => {
  const html = await render('**Bold**, `code` and [a link](/business/reviews).\n\n- one\n- two');
  expect(html).toContain('<strong>Bold</strong>');
  expect(html).toContain('<code>code</code>');
  expect(html).toContain('href="/business/reviews"');
  expect(html).toContain('<li>one</li>');
});

test('a note runs nothing: HTML is dropped, braces stay text, javascript: links are blocked', async () => {
  const html = await render(
    [
      'Env {globalThis.process.env.HOME} and {1+1}',
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      '<iframe src="https://evil.example"></iframe>',
      '[click](javascript:alert(1))',
    ].join('\n\n'),
  );
  expect(html).toContain('{globalThis.process.env.HOME}');
  expect(html).toContain('{1+1}');
  expect(html).not.toContain('<script');
  expect(html).not.toContain('<img');
  expect(html).not.toContain('<iframe');
  expect(html).not.toContain('onerror');
  expect(html).not.toMatch(/href="javascript:alert/);
});
