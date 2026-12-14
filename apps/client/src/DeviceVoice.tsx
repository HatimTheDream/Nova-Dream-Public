import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { AssistantOperation, ConversationHistory } from '../../../packages/domain/assistant';
import { localDictation, type LocalDictation } from './local-dictation';
import type { ReadAloud } from './read-aloud';
import './device-voice.css';

import { spokenReply, type SpokenTurn } from './spoken-reply';
export type { SpokenTurn } from './spoken-reply';
export type VoiceHandoff = MutableRefObject<SpokenTurn | undefined>;

type Options = {
  handoff?: VoiceHandoff;
  conversationId?: string;
  history?: ConversationHistory;
  operations: AssistantOperation[];
  reader: ReadAloud;
  blocked: boolean;
  append: (text: string) => boolean;
};

/** Speech never sends a message. Use the normal editor and submission receipt,
 * then read only the completed answer belonging to that exact request. */
export function useDeviceVoice({
  handoff,
  conversationId,
  history,
  operations,
  reader,
  blocked,
  append,
}: Options) {
  const [turn, setTurn] = useState(() => {
    const pending = handoff?.current;
    return pending && pending.expires > Date.now() && pending.conversationId === conversationId
      ? pending
      : undefined;
  });
  const [open, setOpen] = useState(!!turn);
  const [spoken, setSpoken] = useState(!!turn);
  const [message, setMessage] = useState('');
  const [listening, setListening] = useState(false);
  const mic = useRef<LocalDictation | undefined>(undefined);
  const panel = useRef<HTMLDivElement>(null);
  const generation = useRef(0);

  const release = () => {
    generation.current++;
    mic.current?.abort();
    mic.current = undefined;
    reader.stop();
  };
  const close = () => {
    release();
    setOpen(false);
    setSpoken(false);
    setTurn(undefined);
    setListening(false);
    setMessage('');
  };

  useEffect(() => {
    if (handoff) handoff.current = undefined;
    return release;
  }, []);
  useEffect(() => {
    if (!open) return;
    const hidden = () => {
      if (document.hidden || panel.current?.closest('[hidden],[inert]')) close();
    };
    const observer = new MutationObserver(hidden);
    for (let node: HTMLElement | null = panel.current; node; node = node.parentElement)
      observer.observe(node, { attributes: true, attributeFilter: ['hidden', 'inert'] });
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', close);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', close);
    };
  }, [open]);
  useEffect(() => {
    if (blocked && open) close();
  }, [blocked, open]);
  useEffect(() => {
    if (blocked || !open || !turn || document.hidden || panel.current?.closest('[hidden],[inert]')) return;
    if (Date.now() > turn.expires) {
      setTurn(undefined);
      return;
    }
    const reply = spokenReply(turn, operations, history);
    if (!reply) return;
    setTurn(undefined);
    reader.start(reply.novaId ?? reply.id, reply.authoredText ?? reply.text);
  }, [turn, open, history, operations, reader, blocked]);

  const talk = async (readReplies = true) => {
    if (listening) {
      if (mic.current) mic.current.stop();
      else close();
      return;
    }
    release();
    const run = generation.current;
    setOpen(true);
    setSpoken(spoken || readReplies);
    setTurn(undefined);
    setListening(true);
    setMessage('Checking this device…');
    const input = await localDictation();
    if (run !== generation.current || document.hidden || panel.current?.closest('[hidden],[inert]')) {
      input?.abort();
      return;
    }
    if (!input) {
      setListening(false);
      setMessage('Offline dictation is unavailable here. Type your message instead.');
      return;
    }
    let captured = '';
    mic.current = input;
    setMessage('Listening…');
    input.start(
      (text) => {
        captured = text;
        setMessage(text);
      },
      (error) => {
        if (run !== generation.current) return;
        mic.current = undefined;
        setListening(false);
        if (captured && !append(captured)) {
          setMessage('Could not keep the full draft. Copy your words before leaving. ' + captured);
          return;
        }
        setMessage(
          error ||
            (captured
              ? 'Review your words, then send. Drafts sync with Nova.'
              : 'No speech heard. Try again.')
        );
      }
    );
  };

  // New chats replace their editor after the owner sends the first message.
  // Carry only its short-lived receipt across that one transition.
  const submitGeneration = generation.current;
  const submitted = (result: AssistantOperation) => {
    if (
      !open ||
      !result?.id ||
      generation.current !== submitGeneration ||
      blocked ||
      document.hidden ||
      panel.current?.closest('[hidden],[inert]')
    )
      return;
    if (!spoken) {
      close();
      return;
    }
    const next = {
      conversationId: result.conversationId,
      operationId: result.id,
      expires: Date.now() + 180000,
    };
    if (result.conversationId === conversationId) setTurn(next);
    else if (handoff) handoff.current = next;
    setMessage('');
  };
  return {
    open,
    listening,
    close,
    talk,
    submitted,
    panel: open && (
      <div ref={panel} className="device-voice" role="group" aria-label="Device voice">
        <div>
          <strong>{spoken ? 'Device voice · Replies aloud' : 'Device dictation'}</strong>
          <span role="status">
            {message || (turn ? 'Waiting for this reply…' : 'Tap Talk or type. Send when ready.')}
          </span>
        </div>
        <button type="button" className="compact-action" onClick={() => void talk(spoken)}>
          {listening ? 'Stop' : 'Talk'}
        </button>
        <button type="button" className="text-button" onClick={close}>
          End
        </button>
      </div>
    ),
  };
}
