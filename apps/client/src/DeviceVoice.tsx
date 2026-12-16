import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import type { AssistantOperation, ConversationHistory } from '../../../packages/domain/assistant';
import type { VoiceDraft } from './useVoiceDraft';
import type { SpeechSelection } from './dictation-draft';
import { localDictation, type LocalDictation } from './local-dictation';
import type { DeviceReader } from './read-aloud';
import { DeviceVoiceBar } from './DeviceVoiceBar';

import { canFollowReply, spokenReply, unchangedReply, type FinishedReply, type SpokenTurn } from './spoken-reply';
export type { SpokenTurn } from './spoken-reply';
export type VoiceHandoff = MutableRefObject<SpokenTurn | undefined>;

type Capture = {
  scope: string;
  anchor: SpeechSelection;
  probe: AbortController;
  mic?: LocalDictation;
  followUp?: FinishedReply;
  caption: string;
  final: string;
};

// Captions can include a final prefix followed by words still being recognized.
const heard = (active: Capture) => active.caption.trim() || active.final;

type Options = {
  handoff?: VoiceHandoff;
  conversationId?: string;
  history?: ConversationHistory;
  operations: AssistantOperation[];
  reader: DeviceReader;
  playback?: ReactNode;
  blocked: boolean;
  allowRecovery?: boolean;
  allowFollowUp: boolean;
  scope: string;
  connection?: string;
  draft: VoiceDraft;
  historyError: boolean;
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
  allowRecovery = false,
  allowFollowUp,
  scope,
  connection,
  draft,
  historyError,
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
  const [phase, setPhase] = useState<'idle' | 'starting' | 'recording'>('idle');
  const listening = phase !== 'idle';
  const [supported, setSupported] = useState(turn?.listenAfter !== undefined);
  const [listenAfter, setListenAfter] = useState(!!turn?.listenAfter);
  const capture = useRef<Capture | undefined>(undefined);
  const [recovery, showRecovery] = useState('');
  const recovered = useRef('');
  const playing = useRef<FinishedReply | undefined>(undefined);
  const editCount = useRef(0);
  const setRecovery = (words: string) => {
    recovered.current = words;
    showRecovery(words);
    if (words) setListenAfter(false);
  };
  const panel = useRef<HTMLDivElement>(null);
  const review = useRef<HTMLSpanElement>(null);
  const generation = useRef(0);
  const session = { scope, connection, draft, listenAfter, allowFollowUp, operations, history, historyError, blocked, allowRecovery };
  const latest = useRef(session);
  const visible = (field: HTMLElement | null = latest.current.draft.editor.current) =>
    field?.isConnected && !document.hidden && document.hasFocus() && field.getClientRects().length > 0 &&
    !field.closest('[hidden],[inert]') && !document.querySelector('dialog[open]');

  const release = () => {
    generation.current++;
    playing.current = undefined;
    const old = capture.current;
    capture.current = undefined;
    old?.probe.abort();
    old?.mic?.abort();
    reader.stop();
  };
  const close = () => {
    release();
    setOpen(false);
    setSpoken(false);
    setTurn(undefined);
    setPhase('idle');
    setListenAfter(false);
    setSupported(false);
    setCaption('');
    setRecovery('');
    setMessage('');
  };

  function interrupt() {
    const active = capture.current;
    if (!active) return;
    release();
    setListenAfter(false);
    setPhase('idle');
    setCaption('');
    // An interrupted caption is only a suggestion in this editor. Never sync
    // unfinished speech, or turn the user's newer typing into a replacement.
    const words = heard(active);
    setRecovery(words);
    setMessage(words ? 'Microphone off. Insert or discard these words.' : 'Microphone off.');
  }

  // A tab switch can deliver blur and visibilitychange in the same batch.
  // Keep interrupted words only in the editor that owns them.
  function suspend() {
    if (capture.current) interrupt();
    if (!recovered.current) return close();
    release();
    setTurn(undefined);
    setListenAfter(false);
  }

  function retainForNavigation() {
    interrupt();
    if (!recovered.current) return true;
    // The recovery controls may not have mounted yet in this event.
    requestAnimationFrame(() => {
      if (recovered.current && visible(review.current)) review.current?.focus();
    });
    return false;
  }

  function typing() {
    editCount.current++;
    if (turn || playing.current) setListenAfter(false);
    interrupt();
  }

  const mayListen = (reply: FinishedReply) => {
    const current = latest.current;
    return current.listenAfter && current.allowFollowUp && !current.historyError &&
      reader.getSnapshot().phase === 'idle' && canFollowReply(reply, current.operations, current.history);
  };

  function currentInput(active: Capture) {
    if (capture.current !== active) return false;
    const current = latest.current;
    if (current.scope !== active.scope || current.blocked || !visible()) {
      if (current.scope !== active.scope) close();
      else suspend();
      return false;
    }
    const here = current.draft.selection();
    if (!here || active.anchor.text !== here.text ||
        active.anchor.start !== here.start || active.anchor.end !== here.end ||
        (active.followUp && !mayListen(active.followUp))) {
      interrupt();
      return false;
    }
    return true;
  }

  useLayoutEffect(() => {
    const changed = latest.current.scope !== scope;
    const reconnected = latest.current.connection !== connection;
    latest.current = session;
    // A changed owner retires everything. A changed connection retires the
    // microphone and reply invitation while keeping this editor's words.
    if (open && changed) close();
    else if (open && (reconnected || blocked)) {
      if (reconnected || capture.current || !recovered.current) suspend();
      if (spoken) setSpoken(false);
      if (supported) setSupported(false);
    } else if (capture.current) currentInput(capture.current);

    const reply = playing.current;
    if (!reply) return;
    const state = reader.getSnapshot();
    if (state.messageId !== reply.id || state.phase === 'idle' || state.phase === 'error') {
      playing.current = undefined;
    } else if (historyError || !unchangedReply(reply, operations, history)) {
      release();
      setListenAfter(false);
      setMessage('Reply changed. Check the chat before continuing.');
    }
  });
  useLayoutEffect(() => {
    if (handoff) handoff.current = undefined;
    return release;
  }, []);
  useLayoutEffect(() => {
    if (!open) return;
    const hidden = () => {
      if (!visible()) suspend();
    };
    const blurred = () => {
      setListenAfter(false);
      if (capture.current) interrupt();
      else {
        release();
        setTurn(undefined);
        if (!recovery) setMessage('Microphone off.');
      }
    };
    const observer = new MutationObserver(hidden);
    for (let node: HTMLElement | null = panel.current; node; node = node.parentElement)
      observer.observe(node, { attributes: true, attributeFilter: ['hidden', 'inert'] });
    document.addEventListener('visibilitychange', hidden);
    document.addEventListener('focusin', hidden);
    window.addEventListener('blur', blurred);
    window.addEventListener('pagehide', suspend);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', hidden);
      document.removeEventListener('focusin', hidden);
      window.removeEventListener('blur', blurred);
      window.removeEventListener('pagehide', suspend);
    };
  }, [open, recovery]);

  function putWords(anchor: SpeechSelection, words: string) {
    const result = latest.current.draft.insert(anchor, words);
    if (result === 'full' || result === 'changed') {
      setRecovery(words);
      setMessage(result === 'full' ? 'Draft full. Make room or copy these words.' : 'Draft changed. Review these words.');
      return;
    }
    setRecovery('');
    setMessage(result === 'unsaved'
      ? 'Words added. Copy your draft before leaving. Saving failed.'
      : 'Review your words.');
  }

  const talk = async (readReplies = true, followUp?: FinishedReply) => {
    if (recovered.current || latest.current.blocked || !visible() || (followUp && !mayListen(followUp))) return;
    if (capture.current) {
      if (followUp) return;
      if (capture.current.mic) capture.current.mic.stop();
      else close();
      return;
    }
    const anchor = latest.current.draft.selection();
    if (!anchor) return;
    release();
    const active: Capture = {
      scope: latest.current.scope, anchor, probe: new AbortController(), followUp, caption: '', final: '',
    };
    capture.current = active;
    setOpen(true);
    setSpoken(spoken || readReplies);
    setTurn(undefined);
    setPhase('starting');
    setCaption('');
    setRecovery('');
    setMessage('Checking this device…');
    const input = await localDictation(undefined, active.probe.signal);
    if (!currentInput(active)) {
      input?.abort();
      return;
    }
    if (!input) {
      capture.current = undefined;
      setSupported(false);
      setListenAfter(false);
      setPhase('idle');
      setMessage('On-device speech isn’t available. End this session to choose another voice option.');
      return;
    }
    active.mic = input;
    setMessage('Starting microphone…');
    input.start(
      text => {
        if (currentInput(active)) active.final = text;
      },
      error => {
        if (!currentInput(active)) return;
        const words = heard(active);
        if (words && (error || words !== active.final)) return interrupt();
        capture.current = undefined;
        setPhase('idle');
        setCaption('');
        if (error) setListenAfter(false);
        if (active.final) putWords(active.anchor, active.final);
        else setMessage(error || 'No speech heard. Try again.');
      },
      {
        onAudio: () => {
          if (!currentInput(active)) return;
          setPhase('recording');
          setSupported(true);
          setMessage('Listening…');
        },
        onWords: words => {
          if (!currentInput(active)) return;
          active.caption = words;
          setCaption(words);
        },
      }
    );
  };

  function end() {
    if (recovered.current) return;
    const active = capture.current;
    if (active && !currentInput(active)) return;
    if (active && heard(active) !== active.final) return interrupt();
    if (active?.final) {
      release();
      setPhase('idle');
      setCaption('');
      const result = latest.current.draft.insert(active.anchor, active.final);
      if (result === 'changed' || result === 'full') {
        setRecovery(active.final);
        setMessage('Microphone off. Copy these words before leaving.');
        return;
      }
    }
    close();
  }

  const renderGeneration = generation.current;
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
    if (renderGeneration !== generation.current || blocked || historyError || !open || !turn ||
        !visible() || Date.now() >= turn.expires) return;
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
    const content = reply.authoredText ?? reply.text;
    const finished = { turn, id, textHash: reply.textHash, content };
    playing.current = finished;
    const edits = editCount.current;
    reader.start(id, content, () => {
      playing.current = undefined;
      if (run === generation.current && edits === editCount.current) void talk(true, finished);
    });
  }, [turn, open, history, operations, reader, blocked, historyError]);

  // New chats replace their editor after the owner sends the first message.
  // Keep the mic choice only with that receipt, never in persistent storage.
  const submitted = (result: AssistantOperation) => {
    if (!open || recovered.current || !result?.id || generation.current !== renderGeneration || blocked || !visible()) return;
    if (!spoken) {
      close();
      return;
    }
    // A second typed send can interrupt an earlier spoken answer.
    generation.current++;
    reader.stop();
    setRecovery('');
    const { nativeId, nativeKey, connectionGeneration, nativeRunId } = result;
    const next = {
      conversationId: result.conversationId,
      operationId: result.id,
      origin: { nativeId, nativeKey, connectionGeneration, nativeRunId },
      expires: Date.now() + 180000,
      listenAfter: supported ? latest.current.listenAfter : undefined,
    };
    if (result.conversationId === conversationId) setTurn(next);
    else if (handoff) handoff.current = next;
    setMessage('');
  };
  // The owner may still need to copy or discard a caption after the editor
  // becomes read only. Insertion also requires a current, writable editor.
  const canReview = () => recovery && recovered.current === recovery &&
    latest.current.scope === scope && visible(review.current);
  return {
    open,
    spoken,
    listening,
    close: end,
    typing,
    retainForNavigation,
    reviewing: !!recovery,
    talk,
    submitted,
    panel: !open || (blocked && !recovery) ? playback : (
      <DeviceVoiceBar panel={panel} review={review} spoken={spoken} playback={playback} listening={listening}
        recording={phase === 'recording'} message={message || (turn ? 'Waiting for this reply…' : 'Talk or type to continue.')}
        caption={caption} recovery={recovery} copyOnly={blocked && !allowRecovery} listenAfter={listenAfter}
        showFollowUp={spoken && supported} onFollowUp={setListenAfter}
        onTalk={() => void talk(spoken)} onEnd={end}
        onInsert={() => {
          if (!canReview() || !visible() || (latest.current.blocked && !latest.current.allowRecovery)) return;
          const anchor = latest.current.draft.selection();
          if (anchor) putWords(anchor, recovery);
        }}
        onDiscard={() => {
          if (!canReview()) return;
          setRecovery('');
          setMessage('Microphone off.');
        }} />
    ),
  };
}
