import type { DeviceReader, ReadingState } from './read-aloud';
import { Square, X } from './icons';
import { NovaAssistantMark } from './NovaAssistantMark';
import './read-aloud.css';

export function ReadAloudControls({ reader, state }: { reader: DeviceReader; state: ReadingState }) {
  const active = state.phase !== 'error';
  const stop = active ? 'Stop reading' : 'Dismiss reading notice';
  return <div className="read-aloud-controls" role="group" aria-label="Read aloud controls">
    <NovaAssistantMark expression={state.phase === 'speaking' ? 'speaking' : 'idle'}/>
    <span role="status">{state.error ?? (state.phase === 'preparing' ? 'Preparing…' : state.phase === 'paused' ? 'Paused' : 'Reading aloud')}</span>
    {state.phase === 'error' && state.canUseDevice && <button type="button" className="text-button" onClick={reader.useDeviceVoice} title="Restart this reply from the beginning using device speech">Use device voice</button>}
    {['speaking', 'paused'].includes(state.phase) && <button type="button" className="text-button" onClick={reader.toggle}>{state.phase === 'paused' ? 'Resume' : 'Pause'}</button>}
    <button type="button" className="icon-button" aria-label={stop} title={stop} onClick={reader.stop}>{active ? <Square size={17}/> : <X size={17}/>}</button>
  </div>;
}
