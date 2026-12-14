// Adapted from the fixed Nova Dream CodeBlock; see PROVENANCE.json.
import { useState, useMemo, useEffect, useId, useRef, memo } from 'react';
import { Copy, Check, ChevronDown, ChevronUp } from '../../../icons';
import { HighlightedCode } from './HighlightedCode';

interface CodeBlockProps {
  language: string;
  code: string;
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
      <HighlightedCode
        id={blockId}
        role="region"
        aria-label={`${displayLang} code${preview ? `, first ${PREVIEW_LINES} of ${lineCount} lines` : ''}`}
        tabIndex={wrap ? undefined : 0}
        language={displayLang}
        showLineNumbers={lineCount > 3}
        wrapLongLines={wrap}
      >
        {preview ? excerpt : code}
      </HighlightedCode>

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
