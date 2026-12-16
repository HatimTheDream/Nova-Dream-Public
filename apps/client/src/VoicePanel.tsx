import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { MessageSquare, Mic, MicOff, PhoneOff, Square, VolumeUp, X } from './shell-icons';
import type { Conversation } from '../../../packages/domain/assistant';
import { matchesVoiceReturn, voiceReturn } from './voice-continuity';
import type { VoiceController } from './voice-controller';
import { voiceSourceLabels } from '../../../packages/domain/voice';
import type { AppIconChoice } from '../../../packages/domain/contracts';
import { useAssistantPeople } from './assistant-people';
import { NovaAssistantMark, type AssistantExpression } from './NovaAssistantMark';

/** Presentation only: the workspace controller keeps audio alive across navigation. */
export function VoicePanel({ controller, openConversation, appIcon, floating = false, conversationId, conversations, epoch }: { controller: VoiceController; conversations?: Conversation[]; epoch?: string; openConversation: (id: string) => boolean | void; appIcon: AppIconChoice; floating?: boolean; conversationId?: string | null }) {
  const voice = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const [expanded, setExpanded] = useState(false);
  const { lead } = useAssistantPeople();
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (voice.phase === 'error' || voice.soundBlocked) setExpanded(true);
    else if (voice.phase === 'idle') setExpanded(false);
  }, [voice.phase, voice.soundBlocked]);
  useEffect(() => {
    if (!expanded) return;
    const outside = (event: PointerEvent) => { if (!panel.current?.contains(event.target as Node)) setExpanded(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setExpanded(false); panel.current?.querySelector<HTMLButtonElement>('.voice-summary')?.focus(); } };
    document.addEventListener('pointerdown', outside); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [expanded]);
  if (voice.phase === 'idle') return null;
  const finished = ['ended', 'error'].includes(voice.phase);
  const connecting = ['permission', 'preparing', 'connecting'].includes(voice.phase);
  // The controller's listening flag means detected speech. An open, ready mic
  // should also look attentive during the silence before the next turn.
  const expression = voice.phase === 'connected' ? voice.speaking ? 'speaking' : !voice.muted && !voice.processing ? 'listening' : 'idle' : 'idle';
  const title = finished || voice.phase === 'ending' ? 'Audio is off' : connecting ? 'Connecting' : voice.speaking ? 'Speaking' : voice.muted ? 'Muted' : voice.processing ? 'Thinking' : 'Listening';
  const target = voiceReturn(voice.attempt);
  const chat = target && conversations?.find(item => item.id === target.conversationId);
  const canType = target && epoch && matchesVoiceReturn(target, epoch, chat) && voice.phase === 'connected';
  const switchToText = () => {
    if (!target || !epoch || !canType || !controller.switchToText(target.attemptId, epoch, chat)) return;
    setExpanded(false);
    if (openConversation(target.conversationId) === false) controller.cancelTextFocus(target.attemptId);
  };
  const state = voice.soundBlocked && !finished && voice.phase === 'connected' ? 'Sound Off' :
    voice.phase === 'connected' && voice.stopped ? voice.muted ? 'Muted' : 'Reply Stopped' :
    voice.phase === 'connected' && voice.playing && !voice.muted ? 'Speaking' : title;
  const otherChat = voice.attempt && voice.attempt.target.conversation.id !== conversationId;
  return <section ref={panel} className={`voice-panel voice-bubble ${floating ? 'voice-floating' : ''}`} data-state={voice.phase} aria-label="Voice call">
    <span className="sr-only" role="status">{state}{otherChat ? ` · ${voice.attempt!.target.conversation.title}` : ''}</span>
    <VoiceActivityMark controller={controller} appIcon={appIcon} expression={expression} connecting={connecting} expanded={expanded} title={`${title} · ${voice.message}`} toggle={() => setExpanded(value => !value)}/>
    <div className="voice-state-row">
      <span aria-hidden="true">{state}</span>
      {canType && <button type="button" className="voice-type" onClick={switchToText} aria-label="End audio and continue in text" title="End audio and continue in the original chat"><MessageSquare size={16}/>Type</button>}
    </div>
    <div className="voice-controls">
      {!finished && <><button className={`voice-mute ${voice.muted ? 'is-muted' : ''}`} aria-label={voice.muted ? 'Unmute microphone' : 'Mute microphone'} aria-pressed={voice.muted} title={voice.muted ? 'Unmute microphone' : 'Mute microphone'} disabled={voice.phase === 'ending'} onClick={controller.mute}>{voice.muted ? <MicOff size={20}/> : <Mic size={20}/>}</button>{voice.soundBlocked ? <button aria-label="Enable sound" title="Enable sound" onClick={() => void controller.enableSound()}><VolumeUp size={20}/></button> : <button aria-label="Interrupt speech" title="Interrupt speech" disabled={!voice.speaking && !voice.processing && !voice.playing} onClick={controller.interrupt}><Square size={18}/></button>}<button className="voice-end" disabled={voice.phase === 'ending'} aria-label="End voice call" title="End call" onClick={() => void controller.end()}><PhoneOff size={20}/></button></>}
      {finished && <button className={voice.unsaved ? 'voice-retry-save' : undefined} aria-label={voice.unsaved ? 'Retry saving voice captions' : 'Close voice call'} title={voice.unsaved ? 'Retry saving captions' : 'Close voice call'} onClick={() => void controller.recover()}>{voice.unsaved ? 'Retry Save' : <X size={20}/>}</button>}
    </div>
    {finished && voice.unsaved > 0 && !expanded && <p className="voice-waiting">{voice.unsaved} caption{voice.unsaved === 1 ? '' : 's'} waiting to save</p>}
    {expanded && <div className="voice-details"><div className="voice-status"><p>{voice.message}</p>{voice.soundBlocked && <button onClick={() => void controller.enableSound()}><VolumeUp size={16}/>Enable sound</button>}{voice.unsaved > 0 && <p className="metadata">{voice.unsaved} caption{voice.unsaved === 1 ? '' : 's'} awaiting history save</p>}</div>
      {voice.attempt && (!conversations || matchesVoiceReturn(target, epoch ?? '', chat)) && <button className="voice-conversation" onClick={() => { openConversation(voice.attempt!.target.conversation.id); setExpanded(false); }}><MessageSquare size={15}/><span>{voice.attempt.target.conversation.title}</span></button>}
      {canType && <p className="voice-hint">Type stops the mic and audio. Your existing draft stays in the original chat.</p>}
      {!!voice.turns.length && !otherChat && (!conversations || matchesVoiceReturn(target, epoch ?? '', chat)) && <div className="voice-captions" aria-label="Recent captions">
        {voice.turns.filter(turn => turn.text.trim()).slice(-2).map(turn => <p key={turn.turnId}>
          <strong>{turn.role === 'user' ? 'You' : lead?.name ?? 'Nova'}</strong><span>{turn.text}{(!turn.final || turn.unconfirmed) && <small> · {finished || turn.unconfirmed ? 'Unconfirmed' : 'Live'}</small>}</span>
        </p>)}
      </div>}
      {!!voice.attempt?.target.memory?.entries.length && <details className="voice-sources"><summary>Memories · {voice.attempt.target.memory.entries.length}</summary>{voice.attempt.target.memory.entries.map(entry => <p className="preserve-lines" key={entry.id}>{entry.text}</p>)}<p className="metadata">Captured when this call started.</p></details>}
      {!!voice.attempt?.sources?.length && <details className="voice-sources"><summary>Sources · {voice.attempt.sources.length}</summary>{voice.attempt.sources.map(source => <p className="metadata" key={source.file.id}><a href={`/api/attachments/${source.file.id}`}>{source.file.name}</a> · {source.origin === 'refinement' ? 'Original output · ' : ''}{voiceSourceLabels[source.state]}</p>)}</details>}
    </div>}
  </section>;
}
/** Only the artwork subscribes to audio levels; transcript and call controls do not rerender per sample. */
function VoiceActivityMark({ controller, appIcon, expression, connecting, expanded, title, toggle }: { controller: VoiceController; appIcon: AppIconChoice; expression: AssistantExpression; connecting: boolean; expanded: boolean; title: string; toggle: () => void }) {
  const levels = useSyncExternalStore(controller.subscribeLevels, controller.getLevelsSnapshot);
  const level = connecting ? 0 : expression === 'speaking' ? levels.output : expression === 'listening' ? levels.input : 0;
  return <button className={`voice-summary${connecting ? ' is-connecting' : ''}`} data-expression={connecting ? 'connecting' : expression} style={{ '--voice-level': level } as CSSProperties} aria-label="Voice call details" aria-expanded={expanded} onClick={toggle} title={title}>
    {connecting ? <span className="voice-connection-pulse" aria-hidden="true"/> : <span className="voice-expression" aria-hidden="true">
      <NovaAssistantMark choice={appIcon} expression={expression} className="voice-assistant-mark" width="104" height="104"/>
      {expression === 'listening' && <svg className="voice-listening-cue" viewBox="-18 -6 136 112" fill="none" focusable="false" aria-hidden="true">
        <path className="voice-ear-wave" d="M-1 16Q-9 28-1 40M101 16Q109 28 101 40"/>
        <path className="voice-ear-wave voice-ear-wave-outer" d="M-8 9Q-20 28-8 47M108 9Q120 28 108 47"/>
      </svg>}
    </span>}
  </button>;
}
