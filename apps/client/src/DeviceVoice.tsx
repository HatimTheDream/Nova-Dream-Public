import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import type { AssistantOperation, ConversationHistory } from '../../../packages/domain/assistant';
import { localDictation, type LocalDictation } from './local-dictation';
import type { DeviceReader } from './read-aloud';
import './device-voice.css';

import { canFollowReply, spokenReply, type FinishedReply, type SpokenTurn } from './spoken-reply';
export type { SpokenTurn } from './spoken-reply';
export type VoiceHandoff = MutableRefObject<SpokenTurn | undefined>;

type Options = {
  handoff?: VoiceHandoff;
  conversationId?: string;
  history?: ConversationHistory;
  operations: AssistantOperation[];
  reader: DeviceReader;
  playback?: ReactNode;
  blocked: boolean;
  allowFollowUp: boolean;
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
  playback,
  blocked,
  allowFollowUp,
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
  const [caption, setCaption] = useState('');
  const [listening, setListening] = useState(false);
  const [supported, setSupported] = useState(turn?.listenAfter !== undefined);
  const [listenAfter, setListenAfter] = useState(!!turn?.listenAfter);
  const automatic = useRef<FinishedReply | undefined>(undefined);
  const mic = useRef<LocalDictation | undefined>(undefined);
  const panel = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  const visible = () =>
    !document.hidden &&
    !panel.current?.closest('[hidden],[inert]') &&
    !document.querySelector('dialog[open]');

  const release = () => {
    generation.current++;
    automatic.current = undefined;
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
    setListenAfter(false);
    setSupported(false);
    setCaption('');
    setMessage('');
  };

  const stopFollowUp = () => {
    if (!automatic.current) return;
    release();
    setListening(false);
    setCaption('');
    setMessage('Microphone off.');
  };

  // Playback, submit and device availability all finish asynchronously. Use
  // the latest committed editor state before starting or continuing a mic.
  const latest = useRef({ listenAfter, allowFollowUp, operations, history });
  const mayListen = (reply: FinishedReply) => {
    const current = latest.current;
    return (
      current.listenAfter &&
      current.allowFollowUp &&
      document.hasFocus() &&
      panel.current?.isConnected &&
      visible() &&
      reader.getSnapshot().phase === 'idle' &&
      canFollowReply(reply, current.operations, current.history)
    );
  };
  useLayoutEffect(() => {
    latest.current = { listenAfter, allowFollowUp, operations, history };
    if (blocked && open) close();
    else if (automatic.current && !mayListen(automatic.current)) stopFollowUp();
  });
  useLayoutEffect(() => {
    if (handoff) handoff.current = undefined;
    return release;
  }, []);
  useEffect(() => {
    if (!open) return;
    const hidden = () => {
      if (!visible()) close();
    };
    const blurred = () => {
      setListenAfter(false);
      stopFollowUp();
    };
    const observer = new MutationObserver(hidden);
    for (let node: HTMLElement | null = panel.current; node; node = node.parentElement)
      observer.observe(node, { attributes: true, attributeFilter: ['hidden', 'inert'] });
    document.addEventListener('visibilitychange', hidden);
    document.addEventListener('focusin', hidden);
    window.addEventListener('blur', blurred);
    window.addEventListener('pagehide', close);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', hidden);
      document.removeEventListener('focusin', hidden);
      window.removeEventListener('blur', blurred);
      window.removeEventListener('pagehide', close);
    };
  }, [open]);
  const talk = async (readReplies = true, followUp?: FinishedReply) => {
    if (blocked || !visible() || (followUp && !mayListen(followUp))) return;
    if (listening) {
      if (mic.current) mic.current.stop();
      else close();
      return;
    }
    release();
    automatic.current = followUp;
    const run = generation.current;
    setOpen(true);
    setSpoken(spoken || readReplies);
    setTurn(undefined);
    setListening(true);
    setCaption('');
    setMessage('Checking this device…');
    const input = await localDictation();
    if (run !== generation.current || !visible() || (followUp && !mayListen(followUp))) {
      input?.abort();
      if (run === generation.current) close();
      return;
    }
    if (!input) {
      automatic.current = undefined;
      setSupported(false);
      setListenAfter(false);
      setListening(false);
      setMessage('Offline dictation is unavailable. Type instead.');
      return;
    }
    let captured = '';
    mic.current = input;
    setMessage('Starting microphone…');
    input.start(
      (text) => {
        captured = text;
      },
      (error) => {
        if (run !== generation.current) return;
        if (!visible() || (followUp && !mayListen(followUp))) {
          close();
          return;
        }
        automatic.current = undefined;
        mic.current = undefined;
        setListening(false);
        setCaption('');
        if (error) setListenAfter(false);
        if (captured && !append(captured)) {
          setMessage('Could not keep the full draft. Copy your words before leaving. ' + captured);
          return;
        }
        setMessage(
          error ||
            (captured
              ? 'Review your words. Drafts sync with Nova.'
              : 'No speech heard. Try again.')
        );
      },
      {
        onAudio: () => {
          setSupported(true);
          setMessage('Listening…');
        },
        onWords: setCaption,
      }
    );
  };

  useEffect(() => {
    if (!turn) return;
    const timer = setTimeout(
      () => {
        setTurn(undefined);
        setMessage('Voice timed out. Check the chat for your reply.');
      },
      Math.max(0, turn.expires - Date.now())
    );
    return () => clearTimeout(timer);
  }, [turn]);
  useEffect(() => {
    if (blocked || !open || !turn || !visible() || Date.now() >= turn.expires) return;
    const operation = operations.find((op) => op.id === turn.operationId);
    if (operation?.state === 'failed' || operation?.state === 'cancelled' || operation?.cancelRequested) {
      setTurn(undefined);
      setMessage('Reply stopped. Check the chat before continuing.');
      return;
    }
    const reply = spokenReply(turn, operations, history);
    if (!reply) return;
    setTurn(undefined);
    const id = reply.novaId ?? reply.id;
    const run = generation.current;
    reader.start(id, reply.authoredText ?? reply.text, () => {
      if (run === generation.current) void talk(true, { turn, id, textHash: reply.textHash });
    });
  }, [turn, open, history, operations, reader, blocked]);

  // New chats replace their editor after the owner sends the first message.
  // Keep the mic choice only with that receipt, never in persistent storage.
  const submitGeneration = generation.current;
  const submitted = (result: AssistantOperation) => {
    if (!open || !result?.id || generation.current !== submitGeneration || blocked || !visible()) return;
    if (!spoken) {
      close();
      return;
    }
    // A second typed send can interrupt an earlier spoken answer.
    generation.current++;
    reader.stop();
    const next = {
      conversationId: result.conversationId,
      operationId: result.id,
      expires: Date.now() + 180000,
      listenAfter: supported ? latest.current.listenAfter : undefined,
    };
    if (result.conversationId === conversationId) setTurn(next);
    else if (handoff) handoff.current = next;
    setMessage('');
  };
  return {
    open,
    spoken,
    listening,
    close,
    talk,
    submitted,
    panel: !open ? playback : (
      <div ref={panel} className="device-voice" role="group" aria-label="Device voice">
        {playback || <div>
          <strong>{spoken ? 'Replies aloud' : 'Device dictation'}</strong>
          <span role="status">
            {message || (turn ? 'Waiting for this reply…' : 'Talk or type to continue.')}
          </span>
          {caption && (
            <span className="device-voice-caption" aria-live="off" dir="auto">
              {caption}
            </span>
          )}
        </div>}
        <button type="button" autoFocus={listening} className="compact-action" onClick={() => void talk(spoken)}>
          {listening ? 'Done' : 'Talk'}
        </button>
        <button type="button" className="text-button" title="End voice and keep the draft" onClick={close}>
          End
        </button>
        {spoken && supported && (
          <label className="device-voice-follow">
            <input
              type="checkbox"
              checked={listenAfter}
              onChange={(event) => setListenAfter(event.target.checked)}
            />
            Listen after each reply
          </label>
        )}
      </div>
    ),
  };
}
