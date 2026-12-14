import { useEffect, useRef, useState, type RefObject } from 'react';
import { canonical, type Draft } from '../../../packages/domain/contracts';

type Insertion = { before: Draft; after: Draft; start: number; end: number };
type Options = {
  editor: RefObject<HTMLTextAreaElement | null>;
  draft: Draft;
  change: (update: (current: Draft) => Draft) => boolean;
  replace: (text: string) => void;
  blocked: boolean;
  active: () => boolean;
  notice: (text: string) => void;
};

/** One reversible insertion. Never store a second copy in browser storage. */
export function useDraftStarter({ editor, draft, change, replace, blocked, active, notice }: Options) {
  const [last, setLast] = useState<Insertion>();
  const locked = useRef(blocked);
  locked.current = blocked;

  function write(expected: Draft, text: string, start: number, end: number) {
    const field = editor.current;
    if (!active() || locked.current || !field?.isConnected || field.closest('[inert],[hidden]') || field.value !== expected.text)
      return false;
    let saved: boolean;
    try {
      saved = change(current => {
        // A paste, autosave or remote edit can race the open dialog.
        if (current !== expected && canonical(current) !== canonical(expected)) throw Error('Draft changed');
        return { ...current, text };
      });
    } catch { return false; }
    replace(text);
    if (!saved) notice('Your draft is only in this window. Retry saving before leaving.');
    requestAnimationFrame(() => {
      if (!active() || locked.current || !field.isConnected ||
          field !== editor.current || field.value !== text || field.closest('[inert],[hidden]')) return;
      field.focus({ preventScroll: true });
      field.setSelectionRange(start, end);
      if (end === text.length) field.scrollTop = field.scrollHeight;
    });
    return true;
  }

  function insert(text: string, expected: Draft) {
    const field = editor.current;
    if (!field || !text.trim() || expected.text.endsWith(text)) return false;
    const next = expected.text + (expected.text ? '\n\n' : '') + text;
    const { selectionStart: start, selectionEnd: end } = field;
    if (next.length > 100000 || !write(expected, next, next.length, next.length)) return false;
    setLast({ before: expected, after: { ...expected, text: next }, start, end });
    return true;
  }

  // After an intervening edit, retyping the same text must not revive Undo.
  const unchanged = last && draft.text === last.after.text && canonical(draft) === canonical(last.after);
  useEffect(() => {
    if (last && !unchanged) setLast(undefined);
  }, [last, unchanged]);

  const undo = unchanged && !blocked
    ? () => {
      if (!write(last.after, last.before.text, last.start, last.end))
        notice('The draft changed. Your latest writing is still here.');
      setLast(undefined);
    } : undefined;
  return { insert, undo, blocked };
}
