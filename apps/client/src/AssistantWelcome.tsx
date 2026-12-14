import { useState, type ReactNode } from 'react';
import type { AppIconChoice, Draft, Snapshot } from '../../../packages/domain/contracts';
import { dayOptions, planDayBrief, type DayOptions } from './assistant-day';
import { CalendarDays, Device, Folder, Sparkles, Users, type Icon } from './icons';
import { NovaAssistantMark } from './NovaAssistantMark';
import { Dialog } from './ui';
import './assistant-welcome.css';

type Props = {
  snapshot: Snapshot;
  draft: Draft;
  appIcon: AppIconChoice;
  work: boolean;
  blocked: boolean;
  insert: (text: string, expected: Draft) => boolean;
  undo?: () => void;
  recipients: ReactNode;
  project: () => void;
  team: () => void;
  browser: () => void;
};

const ideas = [
  ['Test it', 'Suggest one small experiment to test the idea and how I’ll know if it works.'],
  ['Build on it', 'Show me three ways to develop the idea. Pick one and explain the first step.'],
  ['Challenge it', 'Find the biggest assumption behind the idea and one way to challenge it.'],
];

type Review = { before: Draft; day?: DayOptions };
function StarterReview({ snapshot, draft, blocked, insert, review, close }:
  Pick<Props, 'snapshot' | 'draft' | 'blocked' | 'insert'> & { review: Review; close: () => void }) {
  const { before, day } = review;
  const [direction, setDirection] = useState(0);
  const [time, setTime] = useState(0);
  const [selected, select] = useState(() => new Set(day?.items.map(item => item.id)));
  const [error, setError] = useState('');
  const writing = !!before.text.trim();
  const prompt = (writing ? '' : 'Ask me to describe my idea first. ') + ideas[direction][1];
  const changed = blocked || draft.text !== before.text || draft.projectId !== before.projectId;
  const add = () => {
    if (changed) return;
    try {
      const text = day ? planDayBrief(snapshot, Date.now(), draft.projectId, { shown: day, selected, time }) : prompt;
      if (before.text.endsWith(text)) return setError('This suggestion is already at the end of your draft.');
      if (before.text.length + (before.text ? 2 : 0) + text.length > 100000) return setError('Shorten the draft to make room.');
      if (!insert(text, before)) return setError('Check your current draft, then try again.');
      close();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Review the current tasks again.');
    }
  };
  return <Dialog title={day ? 'Plan my day' : 'Explore an idea'} size="choice" close={close}>
    <div className="starter-review">
      {day ? <>
        <strong>How much time do you have?</strong>
        <div className="starter-options" role="group" aria-label="Available time">
          {[0, 15, 30, 60].map(minutes => <button type="button" key={minutes}
            aria-pressed={minutes === time} onClick={() => setTime(minutes)}>{minutes ? minutes + ' min' : 'Not sure'}</button>)}
        </div>
        {day.items.length ? <>
          <div className="starter-count"><strong>{day.projectId ? 'This project' : 'Today’s tasks'}</strong>
            <span role="status">{selected.size} of {day.items.length} selected</span></div>
          <p>{day.projectId ? 'Only tasks in this Chat project.' : 'Chat projects and unfiled tasks.'} Titles and estimates only.{day.count > day.items.length && ` Showing the first ${day.items.length} of ${day.count}.`}</p>
          <div className="starter-tasks">
            {day.items.map(item => <label key={item.id}>
              <input type="checkbox" checked={selected.has(item.id)} onChange={event => {
                const next = new Set(selected);
                if (event.target.checked) next.add(item.id); else next.delete(item.id);
                select(next);
              }}/>
              <span dir="auto">{item.title}</span>{item.minutes > 0 && <small>{item.minutes} min</small>}
            </label>)}
          </div>
        </> : <p>Start with one priority. Nova will ask what you’d like to finish today.</p>}
      </> : <>
        <strong>What would help most?</strong>
        <div className="starter-options" role="group" aria-label="Idea direction">
          {ideas.map(([label], i) => <button type="button" key={label} aria-pressed={direction === i}
            onClick={() => setDirection(i)}>{label}</button>)}
        </div>
        <p className="starter-preview" aria-live="polite">{prompt}</p>
      </>}
      {changed || error ? <p className="field-error" role="alert">{changed ? 'Your draft changed. Reopen this suggestion to continue.' : error}</p> :
        <p>{writing ? 'Adds to the end of your draft.' : 'Review and edit before sending.'}</p>}
      <button type="button" className="primary" disabled={changed} onClick={add}>Add to draft</button>
    </div>
  </Dialog>;
}

function Starter({ icon: Mark, label, hint, action, review, disabled }: {
  icon: Icon; label: string; hint: string; action: () => void; review?: boolean; disabled?: boolean;
}) {
  return <button type="button" aria-label={label} aria-haspopup={review ? 'dialog' : undefined}
    disabled={disabled} onClick={action}>
    <Mark size={21}/><span>{label}<small>{hint}</small></span>
  </button>;
}

export function AssistantWelcome(props: Props) {
  const { work, appIcon, draft, snapshot, recipients, blocked, undo } = props;
  const [review, setReview] = useState<Review>();
  return <div className="assistant-welcome" data-writing={!!draft.text || undefined}>
    <div className="starter-art" aria-hidden="true">
      <NovaAssistantMark choice={appIcon} width="88" height="88"/>
    </div>
    <h1>{work ? 'What are we working on?' : 'What’s on your mind?'}</h1>
    <div className="draft-starters">
      {work ? <>
        <Starter icon={Folder} label="New work project" hint="GitHub or a folder" action={props.project}/>
        <Starter icon={Users} label="Team work" hint="Review assignments" action={props.team}/>
        <Starter icon={Device} label="Host browser" hint="Open the workspace" action={props.browser}/>
      </> : <>
        <Starter icon={CalendarDays} label="Plan my day" hint="Choose tasks and time" review disabled={blocked}
          action={() => setReview({ before: draft, day: dayOptions(snapshot, Date.now(), draft.projectId) })}/>
        <Starter icon={Sparkles} label="Explore an idea" hint="Find the next step" review disabled={blocked}
          action={() => setReview({ before: draft })}/>
        {recipients}
      </>}
    </div>
    {undo && <div className="starter-result"><span role="status">Added to draft</span>
      <button type="button" className="text-button starter-undo" onClick={undo}>Undo</button>
    </div>}
    {review && <StarterReview {...props} review={review} close={() => setReview(undefined)}/>}
  </div>;
}
