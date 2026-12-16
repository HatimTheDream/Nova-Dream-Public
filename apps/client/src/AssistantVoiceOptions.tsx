import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import type { VoiceCatalog } from '../../../packages/domain/voice';
import { request } from './api';
import { useAssistantPeople } from './assistant-people';
import { AudioLines, Device, Mic, MessageSquare } from './icons';
import { localDictation } from './local-dictation';
import { NovaAssistantMark } from './NovaAssistantMark';
import { Dialog } from './ui';
import './assistant-voice-options.css';

type Props = {
  mode: 'call' | 'dictation';
  newChat: boolean;
  connected: boolean;
  blocked: boolean;
  onDevice: () => void;
  onKeyboard: () => void;
  onCall: () => void;
  onDictate: (route: string) => void;
  settings: () => void;
  close: () => void;
};

export function AssistantVoiceOptions({ mode, newChat, connected, blocked, onDevice, onKeyboard, onCall, onDictate, settings, close }: Props) {
  const [catalog, setCatalog] = useState<VoiceCatalog | null>();
  const [local, setLocal] = useState<boolean>();
  const [retry, check] = useState(0);
  const { lead } = useAssistantPeople();
  const name = lead?.name ?? 'Nova';
  const call = mode === 'call';
  const mic = !!navigator.mediaDevices?.getUserMedia;
  const voice = catalog?.state === 'available' && catalog.providers.some(p => p.id === 'openai' && p.configured &&
    p.browserSupported && p.models.includes('gpt-realtime-2.1') && (p.voicesByModel['gpt-realtime-2.1'] ?? p.voices).length > 0);
  const route = catalog?.dictationRoute;
  const service = call || route === 'browser:openai' ? 'OpenAI' : route?.slice('relay:'.length);
  const ready = mic && (call ? voice && typeof RTCPeerConnection !== 'undefined' : !!route &&
    (route !== 'browser:openai' || typeof RTCPeerConnection !== 'undefined'));
  const checking = connected && catalog === undefined;

  useEffect(() => {
    const probe = new AbortController();
    const { signal } = probe;
    // Capability checks do not start speech capture or create a conversation.
    setLocal(undefined);
    void localDictation(undefined, signal).then(result => { if (!signal.aborted) setLocal(!!result); });
    setCatalog(undefined);
    if (connected) void request<VoiceCatalog>('assistant/voice/catalog', undefined, signal, 8000)
      .then(next => { if (!signal.aborted) setCatalog(next); })
      .catch(() => { if (!signal.aborted) setCatalog(null); });
    return () => probe.abort();
  }, [connected, retry]);

  // Return focus and remove the modal in the tap itself. Both the on-device
  // recognizer and the mobile keyboard need an active, visible editor.
  const choose = (action: () => void) => {
    flushSync(close);
    action();
  };

  return <Dialog title={call ? 'Voice Chat' : 'Dictation'} size="choice" close={close}>
    <div className="voice-options">
      {call && <div className="voice-person"><NovaAssistantMark/><strong>{name}</strong></div>}
      {checking && <p role="status">Checking voice connection…</p>}
      {connected && ready && <>
        <button type="button" className="voice-choice connected-choice" disabled={blocked}
          onClick={() => { if (!blocked && ready) choose(call ? onCall : () => onDictate(route!)); }}>
          {call ? <AudioLines size={21}/> : <Mic size={21}/>}
          <span><strong>{call ? 'Start Live Call' : 'Start Dictation'}</strong>
          <small>{call ? newChat ? 'Open a new chat and hear replies live.' : 'Talk in this chat and hear replies live.' : 'Review the words in your draft before sending.'}</small></span>
        </button>
        <p className="metadata">{call ? 'Audio and chat context go' : 'Audio goes'} to {service} through OpenClaw.
          {' '}{call && 'OpenClaw selects a connected account. '}Voice limits and charges depend on your plan.</p>
      </>}
      {blocked && ready && <p role="status">Finish the current action before starting connected audio.</p>}
      {connected && !checking && !ready && <div className="voice-help">
        <p role="status">{!mic ? 'This browser cannot open the microphone.' :
          call ? 'A live call isn’t available here.' : 'No connected dictation service is available here.'}</p>
        <div className="button-row"><button type="button" onClick={() => check(n => n + 1)}>Check Again</button>
          <button type="button" onClick={() => choose(settings)}>Voice Settings</button></div>
      </div>}
      {local && <button type="button" className="voice-choice" onClick={() => choose(onDevice)}>
        <Device size={21}/><span><strong>{call ? 'Talk In Turns' : 'Dictate On Device'}</strong>
        <small>{call ? 'Use local speech, review each message, then send for a spoken reply.' : 'This browser converts speech to text locally.'}</small></span>
      </button>}
      {!call && <button type="button" className="voice-choice" onClick={() => choose(onKeyboard)}>
        <MessageSquare size={21}/><span><strong>Use Keyboard Dictation</strong>
        <small>{/Windows/i.test(navigator.userAgent) ? 'Return to your draft, then press Windows + H.' :
          'Return to your draft and tap the microphone on your keyboard.'}</small></span>
      </button>}
      {local === undefined && <p className="metadata" role="status">Checking on-device speech…</p>}
      {call && !local && local !== undefined && !checking && !ready &&
        <p>On-device speech isn’t installed for this language. Use the microphone beside your draft for keyboard dictation.</p>}
    </div>
  </Dialog>;
}
