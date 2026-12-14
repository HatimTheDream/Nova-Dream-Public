import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { AssistantPrerequisite } from './assistant-prerequisite';
import { AlertCircle, ChevronDown, RefreshCw } from './icons';
import { Dialog } from './ui';
import './assistant-connection.css';

type Props = {
  issue?: AssistantPrerequisite;
  editor: RefObject<HTMLTextAreaElement | null>;
  check: () => Promise<unknown>;
  settings: (tab: 'accounts' | 'assistant') => void;
};

/** Keep the draft and its controls reachable, even for a long host error. */
export function AssistantConnectionNotice({ issue, editor, check, settings }: Props) {
  const [details, setDetails] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState('');
  const ownedFocus = useRef(false);
  const pending = useRef(false);
  const title = issue?.title;

  useLayoutEffect(() => {
    setChecked('');
    if (title) return;
    setDetails(false);
    // By the time a status row unmounts its buttons may already be detached.
    if (ownedFocus.current && document.activeElement === document.body)
      editor.current?.focus({ preventScroll: true });
    ownedFocus.current = false;
  }, [title, editor]);

  const refresh = async () => {
    if (pending.current) return;
    pending.current = true;
    setChecking(true);
    try {
      await check();
      setChecked(new Date().toLocaleTimeString());
    } finally {
      pending.current = false;
      setChecking(false);
    }
  };
  return <>
    <span role="status" className="sr-only">{checking ? 'Checking connection' : issue
      ? title + (checked ? ' · Checked ' + checked : '') : ''}</span>
    {issue && <div className="assistant-connection"
      onFocusCapture={() => { ownedFocus.current = true; }}
      onBlurCapture={event => { if (event.relatedTarget) ownedFocus.current = false; }}>
      <button type="button" aria-label={title + ' · Connection details'} aria-haspopup="dialog" onClick={() => setDetails(true)}>
        <AlertCircle size={17}/><span>{title}</span><ChevronDown size={15}/>
      </button>
      <button type="button" aria-label="Check connection" aria-disabled={checking} onClick={() => void refresh()}>
        <RefreshCw size={16}/>{checking ? 'Checking' : 'Check'}
      </button>
      {details && <Dialog title="Assistant connection" size="choice" close={() => setDetails(false)}>
        <div className="connection-explanation">
          <strong>{title}</strong>
          <p>{issue.message}</p>
          {checked && <span className="metadata">Checked {checked}</span>}
          <button type="button" className="primary" onClick={() => {
            setDetails(false);
            settings(issue.section);
          }}>{issue.section === 'accounts' ? 'Open Accounts' : 'Open Assistant Setup'}</button>
        </div>
      </Dialog>}
    </div>}
  </>;
}
