// Adapted from the fixed Nova Dream CodeBlock; see PROVENANCE.json.
import { useState, useMemo, useEffect, useId, useRef, memo } from 'react';
import type { SyntaxHighlighterProps } from 'react-syntax-highlighter';
import SyntaxHighlighter from 'react-syntax-highlighter/dist/esm/prism-light';
import oneDark from 'react-syntax-highlighter/dist/esm/styles/prism/one-dark';
import oneLight from 'react-syntax-highlighter/dist/esm/styles/prism/one-light';
import { Copy, Check, ChevronDown, ChevronUp } from '../../../icons';

// ── Register only the languages we actually need (~50KB vs ~800KB) ──
import javascript from 'react-syntax-highlighter/dist/esm/languages/prism/javascript';
import typescript from 'react-syntax-highlighter/dist/esm/languages/prism/typescript';
import python from 'react-syntax-highlighter/dist/esm/languages/prism/python';
import bash from 'react-syntax-highlighter/dist/esm/languages/prism/bash';
import json from 'react-syntax-highlighter/dist/esm/languages/prism/json';
import css from 'react-syntax-highlighter/dist/esm/languages/prism/css';
import html from 'react-syntax-highlighter/dist/esm/languages/prism/markup';
import yaml from 'react-syntax-highlighter/dist/esm/languages/prism/yaml';
import sql from 'react-syntax-highlighter/dist/esm/languages/prism/sql';
import markdown from 'react-syntax-highlighter/dist/esm/languages/prism/markdown';
import diff from 'react-syntax-highlighter/dist/esm/languages/prism/diff';
import c from 'react-syntax-highlighter/dist/esm/languages/prism/c';
import cpp from 'react-syntax-highlighter/dist/esm/languages/prism/cpp';
import java from 'react-syntax-highlighter/dist/esm/languages/prism/java';
import rust from 'react-syntax-highlighter/dist/esm/languages/prism/rust';
import go from 'react-syntax-highlighter/dist/esm/languages/prism/go';
import docker from 'react-syntax-highlighter/dist/esm/languages/prism/docker';
import toml from 'react-syntax-highlighter/dist/esm/languages/prism/toml';
import ini from 'react-syntax-highlighter/dist/esm/languages/prism/ini';
import jsx from 'react-syntax-highlighter/dist/esm/languages/prism/jsx';
import tsx from 'react-syntax-highlighter/dist/esm/languages/prism/tsx';

SyntaxHighlighter.registerLanguage('javascript', javascript);
SyntaxHighlighter.registerLanguage('js', javascript);
SyntaxHighlighter.registerLanguage('typescript', typescript);
SyntaxHighlighter.registerLanguage('ts', typescript);
SyntaxHighlighter.registerLanguage('python', python);
SyntaxHighlighter.registerLanguage('bash', bash);
SyntaxHighlighter.registerLanguage('sh', bash);
SyntaxHighlighter.registerLanguage('shell', bash);
SyntaxHighlighter.registerLanguage('json', json);
SyntaxHighlighter.registerLanguage('css', css);
SyntaxHighlighter.registerLanguage('html', html);
SyntaxHighlighter.registerLanguage('xml', html);
SyntaxHighlighter.registerLanguage('yaml', yaml);
SyntaxHighlighter.registerLanguage('yml', yaml);
SyntaxHighlighter.registerLanguage('sql', sql);
SyntaxHighlighter.registerLanguage('markdown', markdown);
SyntaxHighlighter.registerLanguage('md', markdown);
SyntaxHighlighter.registerLanguage('diff', diff);
SyntaxHighlighter.registerLanguage('c', c);
SyntaxHighlighter.registerLanguage('lsl', c); // LSL closest match
SyntaxHighlighter.registerLanguage('cpp', cpp);
SyntaxHighlighter.registerLanguage('java', java);
SyntaxHighlighter.registerLanguage('rust', rust);
SyntaxHighlighter.registerLanguage('go', go);
SyntaxHighlighter.registerLanguage('dockerfile', docker);
SyntaxHighlighter.registerLanguage('docker', docker);
SyntaxHighlighter.registerLanguage('toml', toml);
SyntaxHighlighter.registerLanguage('ini', ini);
SyntaxHighlighter.registerLanguage('jsx', jsx);
SyntaxHighlighter.registerLanguage('tsx', tsx);

interface CodeBlockProps {
  language: string;
  code: string;
}

/** Keep the syntax palette while using the workspace surface and spacing. */
function buildTheme(base: NonNullable<SyntaxHighlighterProps['style']>) {
  return {
    ...base,
    'pre[class*="language-"]': {
      ...base['pre[class*="language-"]'],
      background: 'var(--surface)',
      margin: 0,
      padding: '1em',
      borderRadius: 0,
      fontSize: '0.87em',
      direction: 'ltr' as const,
      textAlign: 'left' as const,
      whiteSpace: 'pre-wrap' as const,
      wordBreak: 'break-word' as const,
      overflowWrap: 'break-word' as const,
    },
    'code[class*="language-"]': {
      ...base['code[class*="language-"]'],
      background: 'transparent',
      direction: 'ltr' as const,
      textAlign: 'left' as const,
      whiteSpace: 'pre-wrap' as const,
      wordBreak: 'break-word' as const,
    },
  };
}

const COLLAPSE_THRESHOLD = 30; // Lines before auto-collapse
const PREVIEW_LINES = 10;     // Lines shown when collapsed

type CodeHeaderProps = CodeBlockProps & {
  blockId: string;
  lines: number;
  wrap: boolean;
  toggleWrap: () => void;
};

// Keep clipboard feedback local so a copy never re-highlights a long answer.
function CodeHeader({ code, language, blockId, lines, wrap, toggleWrap }: CodeHeaderProps) {
  const [copy, setCopy] = useState<'idle' | 'copying' | 'copied' | 'manual'>('idle');
  const attempt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const plain = useRef<HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setCopy('idle');
    return () => {
      attempt.current++;
      clearTimeout(timer.current);
    };
  }, [code]);

  async function copyAll() {
    if (copy === 'copying') return;
    const current = ++attempt.current;
    clearTimeout(timer.current);
    setCopy('copying');
    try {
      await navigator.clipboard.writeText(code);
      if (current !== attempt.current) return;
      setCopy('copied');
      timer.current = setTimeout(() => setCopy('idle'), 2000);
    } catch {
      if (current === attempt.current) setCopy('manual');
    }
  }

  const copied = copy === 'copied';
  return (
    <>
      <div className="dc-code-header">
        <span className="dc-code-language">
          {language}
          {lines > COLLAPSE_THRESHOLD && <span className="dc-code-line-count">{lines} lines</span>}
        </span>
        <div className="dc-code-controls">
          <button type="button" aria-controls={blockId} aria-pressed={wrap} onClick={toggleWrap}>
            Wrap Lines
          </button>
          <button
            ref={trigger}
            type="button"
            className="dc-code-copy"
            aria-label={copied ? 'Code copied' : 'Copy code'}
            aria-disabled={copy === 'copying'}
            onClick={copyAll}
          >
            {copied ? <Check size={16} className="dc-copy-success"/> : <Copy size={16}/>}
            <span aria-live="polite">{copied ? 'Copied' : copy === 'copying' ? 'Copying…' : 'Copy'}</span>
          </button>
        </div>
      </div>

      {copy === 'manual' && (
        <div className="dc-code-manual">
          <p role="status">Clipboard unavailable. Select the full code below and use your device’s Copy command.</p>
          <textarea
            ref={plain}
            readOnly
            spellCheck={false}
            rows={4}
            aria-label={`Full ${language} code`}
            value={code}
          />
          <div className="dc-code-controls">
            <button type="button" onClick={() => { plain.current?.focus(); plain.current?.select(); }}>Select All</button>
            <button type="button" onClick={() => { setCopy('idle'); trigger.current?.focus(); }}>Close</button>
          </div>
        </div>
      )}
    </>
  );
}

export const CodeBlock = memo(function CodeBlock({ language, code }: CodeBlockProps) {
  const blockId = useId();
  const [wrap, setWrap] = useState(true);
  const { lineCount, excerpt } = useMemo(() => {
    const lines = code.split('\n');
    return { lineCount: lines.length, excerpt: lines.slice(0, PREVIEW_LINES).join('\n') };
  }, [code]);
  const isLong = lineCount > COLLAPSE_THRESHOLD;
  const [collapsed, setCollapsed] = useState(isLong);
  const preview = collapsed && isLong;
  const displayLang = language || 'text';

  const [isDark, setDark] = useState(() => typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark');
  useEffect(() => {
    const observer = new MutationObserver(() => setDark(document.documentElement.dataset.theme === 'dark'));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  return (
    <div className="dc-code-block" dir="ltr" data-wrap={wrap}>
      <CodeHeader
        blockId={blockId}
        code={code}
        language={displayLang}
        lines={lineCount}
        wrap={wrap}
        toggleWrap={() => setWrap(current => !current)}
      />
      <SyntaxHighlighter
        id={blockId}
        role="region"
        aria-label={`${displayLang} code${preview ? `, first ${PREVIEW_LINES} of ${lineCount} lines` : ''}`}
        tabIndex={wrap ? undefined : 0}
        language={displayLang}
        style={buildTheme(isDark ? oneDark : oneLight)}
        showLineNumbers={lineCount > 3}
        lineNumberStyle={{
          color: 'var(--muted)',
          fontSize: '0.78em',
          paddingRight: '1em',
          minWidth: '2.5em',
          textAlign: 'right',
          userSelect: 'none',
        }}
        wrapLongLines={wrap}
        customStyle={{ background: 'var(--surface)', margin: 0 }}
      >
        {preview ? excerpt : code}
      </SyntaxHighlighter>

      {isLong && (
        <button
          onClick={() => setCollapsed(current => !current)}
          className="dc-code-expand"
          type="button"
          aria-expanded={!collapsed}
          aria-controls={blockId}
        >
          {collapsed ? <><ChevronDown size={13}/> Show all {lineCount} lines</> : <><ChevronUp size={13}/> Collapse code</>}
        </button>
      )}
    </div>
  );
});
