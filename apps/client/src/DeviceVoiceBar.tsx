import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { AudioLines, Check, Mic, MicOff, X } from './icons';
import { NovaAssistantMark } from './NovaAssistantMark';
import './device-voice.css';

type Props = {
  panel: RefObject<HTMLDivElement | null>;
  review: RefObject<HTMLSpanElement | null>;
  listening: boolean;
  recording: boolean;
  spoken: boolean;
  playback: ReactNode;
  message: string;
  caption: string;
  recovery: string;
  copyOnly: boolean;
  listenAfter: boolean;
  showFollowUp: boolean;
  onTalk: () => void;
  onEnd: () => void;
  onInsert: () => void;
  onDiscard: () => void;
  onFollowUp: (value: boolean) => void;
};

export function DeviceVoiceBar({
  panel, review, listening, recording, spoken, playback, message, caption, recovery, copyOnly, listenAfter, showFollowUp,
  onTalk, onEnd, onInsert, onDiscard, onFollowUp,
}: Props) {
  const captions = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const box = captions.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [caption]);

  const Icon = recording ? AudioLines : recovery ? MicOff : Mic;
  return <div ref={panel} className="device-voice" data-recording={recording || undefined}
    role="group" aria-label="Device voice">
    {(!recovery && playback) || <div className="voice-indicator">
      {spoken && !recovery ? <NovaAssistantMark expression={listening ? 'listening' : 'idle'}/>
        : <span className="voice-symbol" aria-hidden="true"><Icon size={19} /></span>}
      <div>
        <strong>{recovery ? 'Interrupted speech' : spoken ? 'Replies aloud' : 'Dictation'}</strong>
        <span role="status">{copyOnly ? 'Select and copy any words you want to keep before discarding.' : message}</span>
      </div>
    </div>}
    {!recovery && <button type="button" autoFocus={listening} className="compact-action" onClick={onTalk}>
      {listening ? <Check size={17} /> : <Mic size={17} />}
      {listening ? 'Done' : 'Talk'}
    </button>}
    {!recovery && <button type="button" className="text-button voice-end" aria-label="End"
      title="End voice and keep the draft" onClick={onEnd}>
      <X size={20} />
    </button>}
    {caption && <span ref={captions} className="device-voice-caption" aria-live="off" dir="auto">
      {caption}
    </span>}
    {recovery && <div className="voice-recovery">
      <span ref={review} role="region" aria-label="Interrupted words" dir="auto" tabIndex={0} style={{ userSelect: 'text' }}>{recovery}</span>
      <div>
        {!copyOnly && <button type="button" className="compact-action" onClick={onInsert}>Insert words</button>}
        <button type="button" className="text-button" onClick={onDiscard}>Discard words</button>
      </div>
    </div>}
    {showFollowUp && !recovery && <label className="device-voice-follow">
      <input type="checkbox" checked={listenAfter} onChange={event => onFollowUp(event.target.checked)} />
      Listen after each reply
    </label>}
  </div>;
}
