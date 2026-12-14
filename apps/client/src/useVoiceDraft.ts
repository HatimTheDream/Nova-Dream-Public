import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { Draft } from '../../../packages/domain/contracts';
import { insertSpeech, type SpeechSelection } from './dictation-draft';
import type { useRetained } from './useWorkspace';

type Journal = Pick<ReturnType<typeof useRetained<Draft>>, 'value' | 'change'>;
export type VoiceDraft = ReturnType<typeof useVoiceDraft>;

/** Local captions have no write access. A final result uses the selection
 * captured before the microphone opened, only in that unchanged editor. */
export function useVoiceDraft(editor: RefObject<HTMLTextAreaElement | null>, journal: Journal) {
  const pendingCaret = useRef<{ text: string; caret: number; resume: Element | null } | null>(null);
  const text = journal.value.text;

  useLayoutEffect(() => {
    const target = pendingCaret.current;
    if (!target) return;
    pendingCaret.current = null;
    const field = editor.current;
    if (!field || field.value !== target.text) return;
    // Resume keyboard editing without summoning a touch keyboard or stealing
    // focus from another control the user chose during recognition.
    if (target.resume && document.hasFocus() && matchMedia('(pointer: fine)').matches &&
        (document.activeElement === target.resume || document.activeElement === document.body)) {
      field.focus({ preventScroll: true });
    }
    field.setSelectionRange(target.caret, target.caret);
  });

  function selection(): SpeechSelection | undefined {
    const field = editor.current;
    if (!field?.isConnected || field.value !== text) return;
    return { text, start: field.selectionStart, end: field.selectionEnd };
  }

  function insert(anchor: SpeechSelection, words: string): 'kept' | 'changed' | 'full' | 'unsaved' {
    if (text !== anchor.text || editor.current?.value !== anchor.text) return 'changed';
    let next;
    try {
      next = insertSpeech(anchor, words);
    } catch {
      return 'full';
    }
    // The journal ref may already contain a newer edit awaiting React's commit.
    // Throw before persist on that race, so even a no-op cannot mark it dirty.
    const changed = new Error('Draft changed.');
    let kept = true;
    try {
      if (next.text !== text) kept = journal.change(current => {
        if (current.text !== text) throw changed;
        return { ...current, text: next.text };
      });
    } catch (error) {
      if (error === changed) return 'changed';
      throw error;
    }
    const active = document.activeElement;
    pendingCaret.current = { ...next, resume: active?.closest('.device-voice button') ?? null };
    return kept ? 'kept' : 'unsaved';
  }

  return { text, editor, selection, insert };
}
