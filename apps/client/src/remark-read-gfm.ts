import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import type {} from 'remark-parse';
import type { Plugin } from 'unified';

// Use the same two public parsers as remark-gfm. Neither preview writes Markdown,
// so registering its Markdown serializer would ship unused formatting code.
export const remarkReadGfm: Plugin = function () {
  const data = this.data();
  (data.micromarkExtensions ??= []).push(gfm());
  (data.fromMarkdownExtensions ??= []).push(gfmFromMarkdown());
};
