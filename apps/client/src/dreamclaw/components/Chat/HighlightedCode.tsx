import { useMemo, type ComponentProps, type ReactNode } from 'react';
import { refractor } from 'refractor/core';
import javascript from 'refractor/javascript';
import typescript from 'refractor/typescript';
import python from 'refractor/python';
import bash from 'refractor/bash';
import json from 'refractor/json';
import css from 'refractor/css';
import html from 'refractor/markup';
import yaml from 'refractor/yaml';
import sql from 'refractor/sql';
import markdown from 'refractor/markdown';
import diff from 'refractor/diff';
import c from 'refractor/c';
import cpp from 'refractor/cpp';
import java from 'refractor/java';
import rust from 'refractor/rust';
import go from 'refractor/go';
import docker from 'refractor/docker';
import toml from 'refractor/toml';
import ini from 'refractor/ini';
import jsx from 'refractor/jsx';
import tsx from 'refractor/tsx';

// Register the same Prism grammars as before. Each module includes its own aliases.
for (const syntax of [javascript, typescript, python, bash, json, css, html, yaml, sql, markdown,
  diff, c, cpp, java, rust, go, docker, toml, ini, jsx, tsx]) refractor.register(syntax);
refractor.alias('c', 'lsl');

type Tokens = ReturnType<typeof refractor.highlight>['children'];

// Render text and token classes only. Ignore markup, metadata and link
// attributes from the grammar. Keep each source line intact across wrapping.
function highlight(source: string, language: string): ReactNode[] {
  const lines: ReactNode[][] = [[]];
  let offset = 0;
  function visit(nodes: Tokens, classes: string) {
    for (const node of nodes) {
      if (node.type === 'element') {
        const names = node.properties.className;
        visit(node.children, Array.isArray(names) ? classes + ' ' + names.join(' ') : classes);
      } else if (node.type === 'text') {
        if (!source.startsWith(node.value, offset)) throw Error('Changed token text');
        offset += node.value.length;
        node.value.split('\n').forEach((part, index) => {
          if (index) lines.push([]);
          const line = lines[lines.length - 1];
          if (part) line.push(classes ? <span key={line.length} className={classes.trim()}>{part}</span> : part);
        });
      }
    }
  }
  if (refractor.registered(language)) {
    try {
      visit(refractor.highlight(source, language).children, '');
      if (offset === source.length) return lines;
    } catch { /* Keep the original text if the grammar cannot render it. */ }
  }
  return source.split('\n');
}

type Props = ComponentProps<'pre'> & {
  children: string; language: string; showLineNumbers: boolean; wrapLongLines: boolean;
};

export function HighlightedCode({ children, language, showLineNumbers, wrapLongLines, ...props }: Props) {
  const lines = useMemo(() => highlight(children, language), [children, language]);
  return <pre {...props} data-wrap={wrapLongLines}><code>{lines.map((line, i) =>
    <span key={i} className="dc-code-line">
      {showLineNumbers && <span className="dc-line-number" aria-hidden="true" data-line={i + 1}/>}
      {line}{i < lines.length - 1 && '\n'}
    </span>
  )}</code></pre>;
}
