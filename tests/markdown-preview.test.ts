import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { Parser } from 'htmlparser2';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import { remarkReadGfm } from '../apps/client/src/remark-read-gfm';
import { HighlightedCode } from '../apps/client/src/dreamclaw/components/Chat/HighlightedCode';

const styles = registerHooks({ load(url, context, next) {
  return url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context);
} });
const { ReplyMarkdown } = await import('../apps/client/src/dreamclaw/components/Chat/ReplyMarkdown');
const { default: ContentPreview } = await import('../apps/client/src/ContentPreview');
styles.deregister();

const table = '| Task | State |\n| :--- | ---: |\n| A \\| B | ~~old~~ |';
const list = '- [ ] Draft\n- [x] Review';
const links = 'https://example.invalid/a?q=b and www.example.invalid or editor@example.invalid';
const footnote = 'Read this[^note] and again[^note].\n\n[^note]: Footnote';
const unsafe = '<img src="/untrusted" onerror="sneaky()">\n\n[blocked](javascript:evil) ![remote](https://example.invalid/p.png)';

test('preview parsers resolve to the same installed engines as the full plugins', () => {
  const local = createRequire(import.meta.url);
  for (const [plugin, engine] of [
    ['remark-gfm', 'mdast-util-gfm'], ['remark-gfm', 'micromark-extension-gfm'],
    ['react-syntax-highlighter', 'refractor/core'],
  ]) {
    assert.equal(local.resolve(engine), createRequire(local.resolve(plugin)).resolve(engine));
  }
});

test('both previews keep the default GitHub Markdown rendering without its writer', () => {
  for (const body of [table, list, links, footnote, unsafe, 'before\n~single~ and ~~double~~',
    '> - [x] next\n> - [ ] later', '~~~js\n~~code~~\n~~~', 'A [link](#anchor) and §~literal~§']) {
    const view = (plugin: typeof remarkReadGfm | typeof remarkGfm) => renderToStaticMarkup(
      createElement(ReactMarkdown, { remarkPlugins: [plugin, remarkBreaks], skipHtml: true, children: body }));
    assert.equal(view(remarkReadGfm), view(remarkGfm), body);
  }
});

test('reply and content previews keep rich text and inert remote media', () => {
  const body = [table, list, links, footnote, unsafe, '^^underlined^^'].join('\n\n');
  const reply = renderToStaticMarkup(createElement(ReplyMarkdown, { text: body }));
  const content = renderToStaticMarkup(createElement(ContentPreview, { value: { format: 'markdown', body, assets: [] } }));
  for (const html of [reply, content]) {
    assert.match(html, /aria-label="Scrollable table"/);
    assert.match(html, /<del>old<\/del>/);
    assert.equal((html.match(/type="checkbox"/g) ?? []).length, 2);
    assert.match(html, /href="https:\/\/example\.invalid\/a\?q=b"/);
    assert.match(html, /href="https:\/\/example\.invalid\/p\.png"/);
    assert.match(html, /rel="noopener noreferrer"/);
    assert.doesNotMatch(html, /<img|onerror|sneaky|javascript:|<script/i);
  }
  assert.match(reply, /<u class="dc-markdown-underline">underlined<\/u>/);
  assert.match(reply, /href="#reply-[^"]+fn-note"/);
  assert.doesNotMatch(reply, /href="(?:http:|mailto:)/);
});

test('streaming code remains literal and links cannot escape the reply policy', () => {
  const text = ['[plain](http://example.invalid) [data](data:text/html,hello)', '~~~js\n~not deleted~ https://example.invalid'].join('\n\n');
  const html = renderToStaticMarkup(createElement(ReplyMarkdown, { text, streaming: true }));
  assert.doesNotMatch(html, /<a |<del>/);
  assert.match(html, /<code>~not deleted~ https:\/\/example\.invalid<\/code>/);
});

test('syntax tokens preserve source and blank lines without inserting executable markup or selectable numbers', () => {
  for (const [language, source] of [
    ['js', '/* multi\nline */\nconst label = "<img src=x onerror=alert(1)>";\n\n'],
    ['tsx', 'const node = <MyButton data-label="<">⚡</MyButton>;'],
    ['html', '<script>evil()</script>\n<a href="javascript:void(0)">Click</a>\n'],
    ['python', 'def add(a, b):\n    return a + b'],
    ['sh', 'echo "$NAME"'],
    ['unknown', 'ab & <img src="/private">  \n\n'],
  ]) {
    const html = renderToStaticMarkup(createElement(HighlightedCode, {
      language, showLineNumbers: true, wrapLongLines: true, children: source,
    }));
    const parts: string[] = [];
    new Parser({ ontext: value => parts.push(value), onopentag(name, attributes) {
      assert.ok(['pre', 'code', 'span'].includes(name));
      if ('data-line' in attributes) assert.equal(attributes['aria-hidden'], 'true');
    } }).end(html);
    assert.equal(parts.join(''), source, language);
    assert.equal((html.match(/data-line=/g) ?? []).length, source.split('\n').length);
    if (language !== 'unknown') assert.match(html, /class="token /, language);
  }
});
