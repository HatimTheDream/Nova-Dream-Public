import { useState, useSyncExternalStore } from 'react';
import { VolumeOff, VolumeUp } from './icons';
import { feedback } from './interaction-feedback';

export function FeedbackSettings() {
  const choices = useSyncExternalStore(feedback.subscribe, feedback.read, feedback.read);
  const [message, setMessage] = useState('');
  const [trying, setTrying] = useState(false);
  const change = (key: keyof typeof choices, value: boolean) => {
    const saved = feedback.save({ ...choices, [key]: value });
    setMessage(saved ? 'Saved on this device.' : 'Browser storage is unavailable. The original setting is unchanged.');
  };
  const preview = async () => {
    if (trying) return;
    setTrying(true);
    const played = await feedback.prepare(true)?.play();
    setMessage(played ? 'Preview played. Your setting is unchanged.' : 'Sound is unavailable. Try again in a focused window outside a call.');
    setTrying(false);
  };
  return <section className="settings-card feedback-settings" aria-labelledby="feedback-heading">
    <h3 id="feedback-heading">Motion And Sound</h3>
    <p>Changes here apply immediately on this device.</p>
    <div className="setting-row"><strong data-setting="motion" tabIndex={-1} id="motion-preference-label">Motion</strong>
      <select aria-labelledby="motion-preference-label" value={choices.reduceMotion ? 'reduce' : 'system'} onChange={e => change('reduceMotion', e.target.value === 'reduce')}>
        <option value="system">Follow Device</option><option value="reduce">Reduce Motion</option>
      </select>
    </div>
    <div className="setting-row"><div><strong data-setting="sound" tabIndex={-1} id="task-sound-label">Task Completion Sound</strong>
      <p>One quiet chime after a confirmed completion. Silent during calls.</p></div>
      <div className="feedback-choices">
        <button type="button" disabled={trying} onClick={() => void preview()}><VolumeUp size={18}/>Preview</button>
        <button type="button" role="switch" aria-checked={choices.sound} aria-labelledby="task-sound-label"
          onClick={() => change('sound', !choices.sound)}>
          {choices.sound ? <VolumeUp size={18}/> : <VolumeOff size={18}/>}{choices.sound ? 'On' : 'Off'}
        </button>
      </div>
    </div>
    {message && <p role="status">{message}</p>}
  </section>;
}
